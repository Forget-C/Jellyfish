"""Optional development tracing, loaded only by serving processes."""

from contextlib import contextmanager
import logging
import re

from opentelemetry import trace
from opentelemetry.context import Context
from opentelemetry.trace.propagation.tracecontext import TraceContextTextMapPropagator
from opentelemetry.instrumentation.fastapi import FastAPIInstrumentor
from opentelemetry.sdk.resources import Resource
from opentelemetry.sdk.trace import ReadableSpan, SpanLimits, TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor
from opentelemetry.sdk.trace.sampling import DEFAULT_ON
from opentelemetry.trace import SpanContext, Status

from app.trace_ids import REQUEST_UUID, safe_id

PERSON_TARGETS = ("appearance_candidate", "library_appearance_candidate", "actor_portrait", "character_look_image_slot")
DRAFT_ROUTE = "/studio/chapters/{chapter_id}/storyboard-drafts/{draft_id}/"
PLAN_ROUTE = "/studio/chapters/{chapter_id}/shooting-plans/{plan_id}/"
RECEIPT_ROUTES = (PLAN_ROUTE + "increment-receipts/{request_id}", PLAN_ROUTE + "delivery-receipts/{request_id}")
DELIVERY_ROUTES = tuple(
    PLAN_ROUTE + action for action in (
        "first-delivery", "add-shots", "apply-design", "apply-dynamic", "video-config", "fill-prompt", "replace-prompts",
    )
)
IDEA_ROUTE = "/text/idea/tasks"
CHAPTER_TARGETS = (
    "storyboard_objects", "storyboard_clues", "storyboard_organization",
    "storyboard_division", "directing_chapter",
    "chapter_idea", "script_simplification", "text_simplification", "chapter_draft_analysis", "chapter_analysis", "shooting_direction",
)
ROUTE = "/text/simplification/tasks"
ANALYSIS_ROUTE = "/studio/chapters/drafts/analysis/tasks"
CHAPTER_ROUTE = "/studio/chapters/{chapter_id}/analysis/tasks"
CANCEL_ROUTE = "/film/tasks/{task_id}/cancel"
RETRY_ROUTE = "/studio/chapters/{chapter_id}/simplification/tasks/{task_id}/retry"


def _identity(context):
    if context is None:
        return None
    return SpanContext(context.trace_id, context.span_id, context.is_remote, context.trace_flags)


def _person_ids(**ids):
    """只接收业务 UUID，跳过任意客户端名称和旧标识。"""
    return {f"person.{key}": value for key, value in ids.items() if safe_id(value)}


def _storyboard_save(task_id, action):
    if safe_id(task_id):
        trace.get_current_span().set_attributes({"task.id": task_id, "storyboard.action": action})


def _candidate_save(task_id):
    """仅关联已核实归属的候选。采用结果另看请求状态和正式记录。"""
    trace.get_current_span().set_attribute("task.id", task_id)


def _project_choice(action, *, differences=None, receipt=None, reused=False):
    """单项决定只接收契约枚举，提交成功与否还需核对 HTTP 状态。"""
    span = trace.get_current_span()
    span.set_attribute("project.decision", action)
    if differences is not None:
        span.set_attribute("project.differences", differences)
    if receipt:
        results = receipt.result["results"]
        span.set_attributes({
            "request.id": receipt.request_id, "receipt.reused": reused,
            "project.groups": len(results), "project.applied": sum(row["applied"] for row in results),
        })


def _person_choice(action, **ids):
    trace.get_current_span().set_attributes({"person.action": action, **_person_ids(**ids)})


def _scene_look(view, choice):
    """只记录已回读的主选位置，批量更新不逐图展开。"""
    if not choice.photo:
        return
    target = choice.scene_id, choice.participant_id, choice.item_id
    for obj in view.production_objects:
        for use in obj.uses:
            if (use.scene_id, use.participant_id, use.item_id) == target and use.look_photo == choice.photo:
                photo = use.look_photo
                _person_choice("scene_look", plan_id=str(view.id), scene_id=use.scene_id,
                               participant_id=use.participant_id, item_id=use.item_id,
                               character_id=photo.character_id, look_id=photo.look_id,
                               image_id=photo.look_image_id, file_id=photo.file_id,
                               actor_id=use.look_actor.id if use.look_actor else None)
                return


def media_references(task, snapshot):
    """按实际图片输入顺序记录文件与用途，不读取传输内容。"""
    if task.target_type == "canvas_node" and hasattr(snapshot.media, "references"):
        refs = sorted(snapshot.media.references, key=lambda ref: ref.ordinal)
        trace.get_current_span().set_attributes(_canvas_images(refs))
        return
    if task.target_type not in PERSON_TARGETS or not snapshot.media:
        return
    ordered = sorted(snapshot.media.references, key=lambda ref: ref.ordinal)
    purposes = task.input_snapshot.get("candidate_purposes") or []
    items = []
    for index, ref in enumerate(ordered):
        if not _person_ids(file_id=ref.file_id):
            return
        if task.target_type == "character_look_image_slot":
            roles = [item.role for item in snapshot.asset_references or [] if item.file_id == ref.file_id]
        elif isinstance(purposes, list) and index < len(purposes) and purposes[index] in (
                "appearance", "role", "look", "costume_prop", "other"):
            roles = [purposes[index]]
        else:
            roles = []
        items.append("+".join(roles) + ":" + ref.file_id)
    if items:
        trace.get_current_span().set_attribute("person.references", items)


def _canvas_save(previous, document, revision):
    """按实际保存差异记录选片、历史另存和提示词修改，不推断修改原因。"""
    from app.services.generation_canvas.shot_selections import selected_positions
    from app.schemas.generation_canvas import MediaContentCard, ModelCard

    prior = {key: item.selection for key, item in selected_positions(previous)}
    known = {card.id: card for card in previous.cards}
    selected = [(pick.card_id, pick.run_id, pick.file_id) for key, item in selected_positions(document)
                if (pick := item.selection) != prior.get(key) and pick.run_id]
    history = [(card.id, card.origin.run_id, card.file_id) for card in document.cards
               if card.id not in known and isinstance(card, MediaContentCard) and card.origin]
    data = {}
    changed = [card.id for card in document.cards if isinstance(card, ModelCard)
               and isinstance(known.get(card.id), ModelCard) and card.prompt != known[card.id].prompt]
    if 0 < len(changed) <= 32 and all(map(safe_id, changed)):
        data["canvas.prompt_changed"] = changed
    for name, rows in (("canvas.selected", selected), ("canvas.history", history)):
        if rows and len(rows) <= 32 and all(safe_id(value) for row in rows for value in row):
            data[name] = [":".join(row) for row in rows]
    if data and safe_id(document.id):
        trace.get_current_span().set_attributes({**data, "canvas.action": "save", "canvas.id": document.id,
                                                 "canvas.revision": revision})


def _canvas_images(refs):
    """保留整个有序参考列表，无法安全表示时不截断或跳项。"""
    if not refs or len(refs) > 32 or any(not safe_id(item.file_id) for item in refs):
        return {}
    return {"canvas.references": ["image:reference:" + item.file_id for item in refs]}


def _canvas_input(canvas_id, compiled, action, prompt_basis):
    data = {"canvas.action": action}
    for key, value in (("canvas.id", canvas_id), ("canvas.card_id", compiled.card_id)):
        if safe_id(value):
            data[key] = value
    sources = [item.card_id for item in prompt_basis]
    if 0 < len(sources) <= 32 and all(map(safe_id, sources)):
        data["canvas.prompt_basis"] = sources
    if not compiled.video_media and all(item.modality == "image" for item in compiled.media):
        data.update(_canvas_images(compiled.media))
    return data


def _prompt_candidates(groups):
    cards = [edit.card_id for group in groups for edit in group.edits if edit.prompt_preview]
    if 0 < len(cards) <= 32 and all(map(safe_id, cards)):
        trace.get_current_span().set_attribute("canvas.prompt_candidates", cards)


def _canvas_preview(canvas_id, compiled):
    trace.get_current_span().set_attributes(_canvas_input(canvas_id, compiled, "precheck", compiled.prompt_basis_status))


def _canvas_review(provider, report, product):
    """每个视觉验收任务独立关联实际材料与报告，批量提交也不覆盖。"""
    data = {"canvas.action": "review"}
    for key, value in (("canvas.card_id", report.basis.target_card_id), ("canvas.check_id", report.check_card_id),
                       ("canvas.report_id", report.id), ("canvas.file_id", product.file_id)):
        if safe_id(value):
            data[key] = value
    return provider.get_tracer(__name__).start_as_current_span(
        "canvas.review", attributes=data, record_exception=False, set_status_on_exception=False)


def _canvas_submission(provider, node, basis, selection_card):
    """每张卡单独交接，避免集中提交时后一个任务覆盖前一个。"""
    action = "selection" if selection_card else "single"
    data = _canvas_input(node.canvas_id, basis.compiled, action, basis.card.prompt_basis)
    data["canvas.run_id"] = node.run_id
    return provider.get_tracer(__name__).start_as_current_span(
        "canvas.submit", attributes=data, record_exception=False, set_status_on_exception=False)


def _person_output(task, outputs):
    if task.target_type in PERSON_TARGETS and len(outputs) == 1:
        trace.get_current_span().set_attributes(_person_ids(file_id=outputs[0].file_id))


def _identifiers(task, request_id=None):
    attributes = {"task.id": task.id, "operation.name": task.kind}
    previous = vars(task).get("retry_of_task_id")
    if isinstance(previous, str) and re.fullmatch(r"[a-f0-9]{32}", previous):
        attributes["task.retry_of_id"] = previous
    if getattr(task, "target_type", None) in CHAPTER_TARGETS:
        attributes["chapter.target"] = task.target_type
    if attributes.get("chapter.target") in ("chapter_analysis", "chapter_draft_analysis"):
        scope = (task.input_snapshot.get("agent_request") or {}).get("scope")
        if scope in ("classification", "identity_reading", "references", "story_facts", "outline"):
            attributes["chapter.scope"] = scope
    if getattr(task, "target_type", None) in PERSON_TARGETS:
        attributes["person.target"] = task.target_type
        if task.target_type == "actor_portrait":
            attributes.update(_person_ids(actor_id=task.target_id))
        if task.target_type == "character_look_image_slot":
            snapshot = task.input_snapshot
            attributes.update(_person_ids(look_id=task.target_id, character_id=snapshot.get("target_parent_id")))
            receipt = snapshot.get("asset_image_request")
            if isinstance(receipt, dict) and receipt.get("action") in ("create", "edit", "trial", "append", "remake"):
                attributes["person.action"] = receipt["action"]
            audit = snapshot.get("asset_prompt_audit")
            if isinstance(audit, dict):
                actor = audit.get("actual_actor")
                if isinstance(actor, dict):
                    attributes.update(_person_ids(actor_id=actor.get("id")))
                attributes.update(_person_ids(source_image_id=audit.get("look_image_id")))
        view = task.input_snapshot.get("candidate_view") or {}
        if isinstance(view, dict):
            attributes.update(_person_ids(batch_id=view.get("batch_id"), creation_id=view.get("creation_id")))
    if attributes.get("chapter.target") == "storyboard_objects":
        inputs = task.input_snapshot.get("agent_input")
        scene = inputs.get("sequence_id") if isinstance(inputs, dict) else None
        if safe_id(scene):
            attributes["chapter.scene_id"] = scene
    if attributes.get("chapter.target") == "shooting_direction":
        source = (task.input_snapshot.get("agent_request") or {}).get("coordinate_from")
        if isinstance(source, str) and re.fullmatch(r"[a-f0-9]{32}", source):
            attributes["design.coordinated_from"] = source
    operation = task.input_snapshot.get("operation_root")
    if isinstance(operation, str) and re.fullmatch(r"[a-f0-9]{32}", operation):
        attributes["operation.id"] = operation
    # Only expose the editor's UUID form, never arbitrary caller-provided text.
    if request_id is None:
        request_id = task.input_snapshot.get("retry_request_id") or task.input_snapshot.get("agent_request_id")
    if isinstance(request_id, str) and REQUEST_UUID.fullmatch(request_id):
        attributes["request.id"] = request_id
    return attributes


def _traced_task(task):
    if getattr(task, "target_type", None) == "directing_chapter":
        return task.kind == "directing_divide"
    if task.kind == "canvas_check":
        return task.input_snapshot.get("check_category") in ("product_visual", "product_video")
    return task.kind in ("script_simplify", "directing_storyboard") or task.target_type in CHAPTER_TARGETS + PERSON_TARGETS + ("canvas_node",)


def _outline_save(body, formal):
    """只记录已校验的选用位置和回执摘要来源，提交结果另看 HTTP 状态和章节重读。"""
    data = {"outline.summary_formal": formal}
    if body.outline_edit and body.outline_edit.adopt:
        positions = body.outline_edit.adopt
        data["outline.adopt_count"] = len(positions)
        if len(positions) <= 32:
            data["outline.adopt"] = positions
    if isinstance(body.request_id, str) and REQUEST_UUID.fullmatch(body.request_id):
        data["request.id"] = body.request_id
    trace.get_current_span().set_attributes(data)


def trace_delivery(request_id, reused=None, *, found=None, receipt=None):
    """仅标记回执来源，事务仍可能回滚。"""
    span = trace.get_current_span()
    if request_id and REQUEST_UUID.fullmatch(str(request_id)):
        span.set_attribute("request.id", str(request_id))
    if getattr(receipt, "added", None):
        span.set_attributes({
            "delivery.shots": len(receipt.added),
            "delivery.omitted": len(receipt.omitted),
            "delivery.positions": sum(len(item.position_ids or ()) for item in receipt.added),
        })
    if reused is not None:
        span.set_attribute("receipt.reused", reused)
    if found is not None:
        span.set_attribute("receipt.found", found)


def trace_receipt(task, reused):
    """Annotate replay requests without replacing the original execution parent."""
    if not _traced_task(task):
        return
    # 同批会创建多项任务，不能用最后一项覆盖整次提交的身份。
    target = getattr(task, "target_type", None)
    batch = target == "chapter_draft_analysis" and task.input_snapshot.get("chapter_batch")
    if not batch and target not in ("storyboard_objects", "storyboard_clues", "storyboard_organization", "storyboard_draft"):
        trace.get_current_span().set_attributes({**_identifiers(task), "receipt.reused": reused})
    if reused:
        return
    carrier = {}
    TraceContextTextMapPropagator().inject(carrier)
    if "traceparent" in carrier:
        task.input_snapshot["_traceparent"] = carrier["traceparent"]


def trace_cancel(task):
    """Correlate authorized cancellations without collecting the reason."""
    if _traced_task(task):
        trace.get_current_span().set_attributes(_identifiers(task, ""))


def trace_decision(task, request_id, replay, queued):
    """Only an accepted continuation supplies the next execution parent."""
    trace.get_current_span().set_attributes({
        **_identifiers(task, request_id), "receipt.reused": replay,
    })
    if queued:
        carrier = {}
        TraceContextTextMapPropagator().inject(carrier)
        snapshot = dict(task.input_snapshot)
        snapshot.pop("_traceparent", None)
        if "traceparent" in carrier:
            snapshot["_traceparent"] = carrier["traceparent"]
        task.input_snapshot = snapshot


@contextmanager
def task_execution(provider, task):
    """Scope the consumer to this job, never the scheduler or another job."""
    if not _traced_task(task):
        yield
        return
    value = task.input_snapshot.get("_traceparent")
    carrier = {"traceparent": value} if isinstance(value, str) and len(value) == 55 else {}
    parent = TraceContextTextMapPropagator().extract(carrier, context=Context())
    from app.output_tracing import observe
    with provider.get_tracer(__name__).start_as_current_span(
        "task.execute", context=parent, kind=trace.SpanKind.CONSUMER,
        attributes=_identifiers(task), record_exception=False, set_status_on_exception=False,
    ), observe(provider):
        yield


class RequestBatch(BatchSpanProcessor):
    """Only enqueue allowlisted request and task metadata."""

    def on_end(self, span):
        attributes = span.attributes
        method = attributes.get("http.request.method", attributes.get("http.method"))
        submission = span.name in ("canvas.submit", "canvas.review") and span.instrumentation_scope.name == __name__
        if submission or (span.kind == trace.SpanKind.CONSUMER and span.name == "task.execute"):
            safe = self._identifiers(attributes)
            safe.update({key: attributes[key] for key in (
                'outline.delivery', 'outline.events', 'outline.relations', 'outline.questions', 'outline.features',
                'outline.events_count', 'outline.relations_count', 'outline.questions_count', 'outline.features_count',
                'division.analysis',
                'chapter.reused_references', 'output.adoption', 'output.adoption_reason', 'task.recovery', 'task.call_id', 'task.receipt',
                "storyboard.review", "storyboard.recheck", "storyboard.repair", "storyboard.scope_size",
                "storyboard.changes", "storyboard.outcome",
                'design.coordinated_from', 'design.review_method', 'design.director', 'design.staging',
                'design.recommendation', 'design.problem', 'design.text', 'design.review_dependencies',
                'design.profession', 'design.status', 'design.suggestion', 'design.scene_requirement',
                'design.statement', 'design.creative_direction', 'design.directing_requirements',
                'design.art_requirements', 'design.performance_requirements', 'design.editing_requirements',
                'design.sound_requirements', 'design.cinematography_requirements', 'design.script_requirements',
                'script.existing_rules', 'script.model_rules', 'script.direct',
                'script.coverage_rejected', 'script.repaired', 'script.boundary_wait',
                'facts.stop', 'facts.review_stop', 'facts.goal',
                'person.references', 'facts.coverage_action', 'facts.ownership', 'facts.ownership_action',
            ) if key in attributes})
            self._enqueue(span, span.name, safe)
            return
        if span.instrumentation_scope.name == "app.output_tracing":
            safe = {key: attributes[key] for key in (
                "openinference.span.kind", "output.schema", "output.outcome",
                "storyboard.change", "storyboard.before", "storyboard.after",
                "output.errors", "output.location", "output.reason", "input.value", "output.value",
                "organization.before", "organization.after", "organization.reused", "organization.independent",
                "card.id", "shot.card_id", "segment.id", "production.model_id", "production.seconds",
                "production.references", "production.bindings", "production.mode", "segment.number", "prompt.source",
                "division.outcome", "chapter.location", "chapter.passage", "chapter.cursor",
                "chapter.start", "chapter.end", "chapter.ranges", "chapter.reused_segments", "chapter.segments",
            ) if key in attributes}
            self._enqueue(span, span.name, safe)
            return
        if span.instrumentation_scope.name == "app.tool_tracing":
            safe = {key: attributes[key] for key in (
                "openinference.span.kind", "tool.name", "tool.call.id", "tool.outcome",
                "canvas.prompt_candidates",
                "tool.output.characters", "tool.feedback.characters", "project.lookup",
                "specialist.index", "specialist.outcomes",
                "turn.id", "approval.opinions", "approval.results", "approval.receipts",
                "output.value", "specialist.role", "specialist.cards", "specialist.attachments", "specialist.prerequisites",
                "skill.source", "skill.role", "skill.id", "skill.name", "skill.version", "skill.outcome", "skill.duration_ms",
            ) if key in attributes}
            if (safe.get("tool.name") == "submit_analysis_task" and safe_id(attributes.get("task.id"))
                    and isinstance(attributes.get("receipt.reused"), bool)):
                safe.update({"task.id": attributes["task.id"], "receipt.reused": attributes["receipt.reused"]})
            self._enqueue(span, span.name, safe)
            return
        if span.instrumentation_scope.name == "app.workflow_tracing":
            safe = {key: attributes[key] for key in (
                "openinference.span.kind", "workflow.node", "workflow.dependencies", "workflow.received",
                "workflow.specialist", "workflow.entry", "workflow.references", "workflow.checkpoint",
                "workflow.recovery", "workflow.reason", "workflow.limits", "workflow.planned",
            ) if key in attributes}
            self._enqueue(span, span.name, safe)
            return
        if span.instrumentation_scope.name == "app.worker_tracing":
            safe = {key: attributes[key] for key in (
                "storyboard.stage", "framework.messages", "input.value", "model.output_format", "model.remote_continuation",
                *(f"llm.tools.{index}.tool.json_schema" for index in range(16)),
                "llm.prompt_template.template", "llm.prompt_template.variables", "output.value", "input.omitted", "output.omitted",
                "lab.purpose", "turn.id", "stream.outcome", "stream.first_text_ms", "stream.first_tool_ms",
                "model.protocol", "llm.model_name", "llm.invocation_parameters",
                "gen_ai.response.model", "gen_ai.response.finish_reasons",
                "openinference.span.kind", "llm.token_count.prompt", "llm.token_count.completion",
                "llm.token_count.total", "llm.token_count.prompt_details.cache_read",
            ) if key in attributes}
            self._enqueue(span, span.name, safe)
            return
        if span.kind == trace.SpanKind.CLIENT and method == "POST":
            from app.worker_tracing import in_model_call
            if in_model_call():
                safe = {"http.request.method": method}
                self._http_status(attributes, safe)
                self._enqueue(span, method, safe)
            return
        self._api_request(span, method)

    def _api_request(self, span, method):
        attributes = span.attributes
        route = attributes.get("http.route", "")
        cancel = route.endswith(CANCEL_ROUTE) and "task.id" in attributes
        receipt = method == "GET" and route.endswith(RECEIPT_ROUTES)
        allowed = (IDEA_ROUTE, ROUTE, RETRY_ROUTE, ANALYSIS_ROUTE, CHAPTER_ROUTE, PLAN_ROUTE + "direction-tasks", *DELIVERY_ROUTES,
                   "/studio/chapters/analysis-batches", "/studio/chapters/analysis-batches/retry",
                   "/storyboards", "/storyboards/{task_id}/retry",
                   DRAFT_ROUTE + "objects", DRAFT_ROUTE + "object-batch", DRAFT_ROUTE + "object-organization",
                   DRAFT_ROUTE + "object-organization/{task_id}/retry", DRAFT_ROUTE + "analysis", DRAFT_ROUTE + "generate",
                   "/studio/projects/{project_id}/directing/chapters/{chapter_id}/division/tasks")
        person = method in ("POST", "PUT") and ("person.action" in attributes or "person.target" in attributes)
        answer = "task.id" in attributes and route.endswith((
            DRAFT_ROUTE + "tasks/{task_id}/answer", "/chat/sessions/{kind}/{session_id}/turns/{turn_id}/answer",
        ))
        chapter = method == "POST" and (cancel or answer or route.endswith(allowed))
        script = method == "PATCH" and route.endswith("/studio/chapters/{chapter_id}") and "task.id" in attributes
        project = method == "POST" and "project.decision" in attributes
        outline = method == "PATCH" and route.endswith("/studio/chapters/{chapter_id}") and "outline.summary_formal" in attributes
        design = method == "PUT" and route.endswith(PLAN_ROUTE.rstrip("/")) and "task.id" in attributes
        canvas = method == "POST" and route.endswith(("/generation-canvases/{canvas_id}/runs",
                                                       "/generation-canvases/{canvas_id}/run-selection"))
        storyboard = method == "PUT" and route.endswith("/generation-canvases/{canvas_id}") and "storyboard.action" in attributes
        if not any((receipt, person, chapter, project, outline, script, design, storyboard, canvas, "canvas.action" in attributes)):
            return
        safe = {"http.route": route, "http.request.method": method}
        safe.update(self._identifiers(attributes))
        if project:
            safe.update({key: attributes[key] for key in (
                "project.decision", "project.differences", "project.groups", "project.applied",
            ) if key in attributes})
        if outline:
            safe.update({key: attributes[key] for key in (
                "outline.summary_formal", "outline.adopt", "outline.adopt_count",
            ) if key in attributes})
        if route.endswith(DELIVERY_ROUTES):
            for key in ("delivery.shots", "delivery.omitted", "delivery.positions"):
                if isinstance(attributes.get(key), int):
                    safe[key] = attributes[key]
        if receipt and isinstance(attributes.get("receipt.found"), bool):
            safe["receipt.found"] = attributes["receipt.found"]
        if isinstance(attributes.get("receipt.reused"), bool):
            safe["receipt.reused"] = attributes["receipt.reused"]
        self._http_status(attributes, safe)
        for event in span.events:
            if event.name == "exception":
                error = event.attributes.get("exception.type")
                safe["error.type"] = error if error in ("RuntimeError", "ValueError", "TypeError") else "Exception"
                break
        self._enqueue(span, f"{method} {route}", safe)

    @staticmethod
    def _http_status(attributes, safe):
        code = attributes.get("http.response.status_code", attributes.get("http.status_code"))
        if isinstance(code, int):
            safe["http.response.status_code"] = code

    @staticmethod
    def _identifiers(attributes):
        return {key: attributes[key] for key in (
            "canvas.check_id", "canvas.report_id", "canvas.file_id", "canvas.suggestion",
            "canvas.selected", "canvas.history", "canvas.revision", "canvas.prompt_changed",
            "storyboard.action", "canvas.prompt_basis", "canvas.id", "canvas.run_id", "canvas.card_id", "canvas.action", "canvas.references", "chapter.scope",
            "task.id", "task.retry_of_id", "operation.id", "operation.name", "request.id", "chapter.target", "chapter.scene_id", "person.target", "person.batch_id",
            "person.creation_id", "person.actor_id", "person.action", "person.file_id",
            "person.plan_id", "person.scene_id", "person.participant_id", "person.item_id",
            "person.look_id", "person.character_id", "person.source_image_id", "person.image_id", "person.source_look_id",
        ) if key in attributes}

    def _enqueue(self, span, name, safe):
        super().on_end(ReadableSpan(
            name=name, context=_identity(span.context), parent=_identity(span.parent),
            resource=span.resource, attributes=safe, kind=span.kind,
            start_time=span.start_time, end_time=span.end_time, status=Status(span.status.status_code),
            instrumentation_scope=span.instrumentation_scope,
        ))


def _provider(service, exporter):
    """Use an application-local provider so the SDK owns sampling decisions."""
    provider = TracerProvider(
        sampler=DEFAULT_ON,
        span_limits=SpanLimits(max_span_attributes=512, max_attribute_length=131072, max_events=128),
        resource=Resource({
            "service.name": service,
            "deployment.environment.name": "development",
            "openinference.project.name": "jellyfish",
        }),
    )
    provider.add_span_processor(RequestBatch(exporter))
    return provider


def instrument_api(app, exporter):
    """Install the API provider on this application only."""
    provider = _provider("jellyfish-api", exporter)
    FastAPIInstrumentor.instrument_app(app, tracer_provider=provider, exclude_spans=["receive", "send"])
    return provider


def _safe_export_log(record):
    """Drop untrusted receiver reasons, exception details and response text."""
    record.msg = "Local trace export diagnostic. Check the development receiver."
    record.args = ()
    record.exc_info = record.exc_text = record.stack_info = None
    return True


def _exporter(endpoint):
    """Restrict export to the local HTTP receiver."""
    import requests
    from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter

    if not re.fullmatch(r"http://127\.0\.0\.1:[0-9]{1,5}/v1/traces", endpoint):
        raise ValueError("Invalid local trace endpoint")
    logging.getLogger(OTLPSpanExporter.__module__).addFilter(_safe_export_log)
    session = requests.Session()
    session.trust_env = False
    session.max_redirects = 0
    return OTLPSpanExporter(endpoint=endpoint, session=session, timeout=2)


def instrument_worker(exporter):
    """Configure the development SDK in the dedicated Worker process."""
    from app.worker_tracing import install_hooks

    provider = _provider("jellyfish-worker", exporter)
    install_hooks(provider)
    return provider


def start_worker(worker, endpoint):
    """Attach tracing only to the CLI execution instance."""
    if worker.tracing is None:
        from app.services import task_service
        worker.tracing = instrument_worker(_exporter(endpoint))
        task_service.trace_media_output = _person_output


def start_api(app, endpoint):
    """Install once after the reload supervisor has forked."""
    from app.services import task_service
    from app.services.chapters import history, plan_delivery, plan_direction

    if getattr(app.state, "tracing", None):
        return
    from app.worker_tracing import install_hooks

    app.state.tracing = instrument_api(app, _exporter(endpoint))
    install_hooks(app.state.tracing)
    from functools import partial
    from app.services.directing import storyboard_save
    storyboard_save.trace_storyboard_save = _storyboard_save
    from app.services.generation_canvas import planning_tools, post_checks, runtime, store
    post_checks.trace_review = partial(_canvas_review, app.state.tracing)
    store.trace_canvas_save = _canvas_save
    planning_tools.trace_prompt_preview = _prompt_candidates
    runtime.trace_submission = partial(_canvas_submission, app.state.tracing)
    app.state.trace_canvas_preview = _canvas_preview
    app.state.trace_project = _project_choice
    app.state.trace_person = _person_choice
    history.trace_outline_save = _outline_save
    app.state.trace_scene_look = _scene_look
    history.trace_script_save = _candidate_save
    plan_direction.trace_direction_save = _candidate_save
    plan_delivery.trace_delivery = trace_delivery
    task_service.trace_receipt = trace_receipt
    task_service.trace_decision = trace_decision
    task_service.trace_cancel = trace_cancel
    # Starlette has already built the stack to dispatch the lifespan event.
    app.middleware_stack = app.build_middleware_stack()


def trace_workflows(provider, *, nodes):
    """仅为当前确定性执行启用回调。nodes 限开发者核准的静态节点名称。"""
    from app.workflow_tracing import observe
    return observe(provider, nodes)

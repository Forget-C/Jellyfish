"""Manual checks of one retained output and its frozen generation basis."""
from contextlib import nullcontext
from datetime import UTC, datetime
from uuid import uuid4

from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.generation_canvas import CanvasCurrentOutput, CanvasRun, CanvasRunNode, GenerationCanvas
from app.schemas.canvas_checks import (
    CanvasCheckContent, CanvasContentCheckPreview, CanvasCheckBasis, CanvasCheckExecution, CanvasCheckItem, CanvasCheckOmission, CanvasCheckProduct,
    CanvasCheckReportRead, CanvasPostCheckPreview, CanvasPostCheckRequest, CanvasQualityCategory,
)
from app.schemas.generation_canvas import AcceptanceRequirement, CanvasCompiledInput, CanvasDocument, CheckCard, ImageContentCard, TextContentCard, VideoContentCard
from app.services.generation_canvas.acceptance import applicable_requirements
from app.services.generation_canvas.check_media import (
    load_private_image, load_private_video_frame, load_private_video_sequence, owned_check_files,
)
from app.services.generation_canvas.check_models import fits_check_context, supports_check_image, supports_check_video
from app.services.generation_canvas.check_product_text import (
    PRODUCT_TEXT_CATEGORY, PRODUCT_TEXT_LABEL, PRODUCT_TEXT_INSTRUCTIONS, text_product_items,
)
from app.services.generation_canvas.check_product_video import (
    VIDEO_PRODUCT_CHECK, VIDEO_PRODUCT_INSTRUCTIONS, VIDEO_PRODUCT_LABEL, VIDEO_SAMPLE_FPS, VIDEO_SEQUENCE,
)
from app.services.generation_canvas.check_product_visual import (
    VISUAL_PRODUCT_CHECK, VISUAL_PRODUCT_INSTRUCTIONS, VISUAL_PRODUCT_LABEL, visual_check_groups, visual_product_items,
)
from app.services.generation_canvas.check_selection import select_check_items
from app.services.generation_canvas.checks import CHECK_REPORT_TARGET, CanvasChecks, bind_check_plan, check_configuration, check_target, check_targets, persist_check_report
from app.services.generation_canvas.errors import diagnostic
from app.services.generation_canvas.execution_basis import digest
from app.services.generation_canvas.historical_content import CanvasHistoricalContent
from app.services.generation_canvas.output_resolution import CanvasOutputContext
from app.services.task_service import TaskService

QUALITY_REVIEW = '专业审看'
_QUALITY_TOPICS = {
    'artifacts': (('image', 'video'), '画面异常：检查变形、画面破损或不合理的遮挡。'),
    'continuity': (('image', 'video'), '穿帮：检查画面中的人物、道具、服装或环境是否出现矛盾。'),
    'motion': (('video',), '动作自然度：根据视频中的连续动作检查姿态、重心与运动轨迹。'),
    'consistency': (('text',), '文字一致性：检查人物、事件顺序与叙述是否前后矛盾。'),
}


def supports_quality(modality, quality):
    return modality in _QUALITY_TOPICS[quality][0]


def _quality_scope(card, modality, quality):
    topic = _QUALITY_TOPICS[quality][1]
    if not supports_quality(modality, quality):
        raise diagnostic('INVALID_QUALITY_REVIEW', '请在验收卡选择适用于该产物的审看类别', {'card_id': card.id}, blocks=['check'])
    focus = AcceptanceRequirement(id=quality, content=topic, source=QUALITY_REVIEW, stage='post', importance='advisory')
    return card.model_copy(update={'post_check_categories': [PRODUCT_TEXT_CATEGORY], 'disabled_items': []}), focus


def _mark_quality(items, requirements, modality):
    item, = items
    row = requirements[item.id] if modality == 'text' else requirements[item.id]['requirement']
    item.label = row['origin'] = QUALITY_REVIEW
    row['quality_review'] = True
    item.standard = None


def _product(node, output: dict, position: int, revision: int, *, include_text: bool = False) -> CanvasCheckProduct:
    return CanvasCheckProduct(run_id=node.run_id, node_id=node.id, position=position, source=output['source'],
                              generation_status=node.status, result_set_id=node.result_set_id, revision=revision,
                              text=output.get('text') if include_text else None, modality=output['modality'],
                              file_id=output.get('file_id'))


def is_check_product(output):
    if output.get('modality') == 'text':
        return bool((output.get('text') or '').strip())
    return output.get('modality') in ('image', 'video') and bool(output.get('file_id'))


def _historical_basis(node: CanvasRunNode, product: CanvasCheckProduct) -> CanvasCheckBasis:
    """Project the admitted public basis using its historical revision and product identity."""
    original = node.basis or {}
    model = original.get('model') or {}
    parameters = {key: value for key, value in (model.get('params') or {}).items()
                  if key in ('temperature', 'max_tokens', 'max_completion_tokens', 'top_p',
                             'frequency_penalty', 'presence_penalty', 'seed') and type(value) in (int, float)}
    if product.modality != 'text':
        config = (original.get('card') or {}).get('config') or {}
        parameters.update({key: config[key] for key in ('seconds', 'ratio', 'target_ratio', 'count', 'resolution_profile')
                           if key in config})
    if product.modality == 'video':
        parameters['native_audio_output'] = original.get('native_audio_output')
        parameters['audio'] = (model.get('params') or {}).get('audio')
    raw = original.get('input') or {}
    try:
        compiled = CanvasCompiledInput.model_validate({**raw, 'card_id': node.card_id, 'revision': product.revision})
    except ValidationError:
        compiled = CanvasCompiledInput(card_id=node.card_id, revision=product.revision,
                                       text=raw.get('text', '') if isinstance(raw.get('text'), str) else '')
    return CanvasCheckBasis(target_card_id=node.card_id, revision=product.revision, model_id=model.get('id'),
                            input=compiled, parameters=parameters,
                            basis_hash=digest({'original_basis': original, 'product': product.model_dump(mode='json')}))


def select_product_scope(card: CheckCard, items: list[CanvasCheckItem]) -> None:
    """Apply saved post-check categories and per-item exclusions to derived observations."""
    for item in items:
        item.enabled = item.category in card.post_check_categories and item.id not in card.disabled_items


def _fits_product(model, product, rows, edge=None, reference=None):
    if product.modality == 'text':
        return fits_check_context(model, PRODUCT_TEXT_INSTRUCTIONS, {'requirements': rows, 'output_text': product.text}, 0)
    instructions = VIDEO_PRODUCT_INSTRUCTIONS if edge == VIDEO_SEQUENCE else VISUAL_PRODUCT_INSTRUCTIONS
    return fits_check_context(model, instructions, {'requirements': rows}, 1 + int(bool(reference)))


def _product_groups(product, selected, observations, model):
    """先按实际观察方式与对照图片分组，再在完整问题之间划分输入窗口。"""
    if not selected or not model:
        return []
    text = product.modality == 'text'
    groups = ({('text', None): [observations[item.id] for item in selected]} if text
              else visual_check_groups(selected, observations))
    batches = []
    for (edge, reference), rows in groups.items():
        part = []
        for row in rows:
            if part and model.capability_profile and not _fits_product(model, product, [*part, row], edge, reference):
                batches.append(((edge, reference), part))
                part = []
            part.append(row)
        batches.append(((edge, reference), part))
    return batches


def _product_plan(product, card, items, observations, model):
    select_product_scope(card, items)
    for item in items:
        if item.availability == 'ready' and model and model.capability_profile:
            row = observations[item.id]
            fits = (_fits_product(model, product, [row]) if product.modality == 'text'
                    else _fits_product(model, product, [row['requirement']], row['frame_edge'], row['reference_file_id']))
            if not fits:
                item.availability, item.reason = 'unavailable', '本项超过模型输入容量，请调整材料或要求'
        item.estimated_calls = int(item.availability == 'ready')
    selected, _ = select_check_items(items, None)
    batches = _product_groups(product, selected, observations, model)
    if product.modality != 'video':
        return product.modality, len(batches)
    edges = {edge for (edge, _), _ in batches}
    method = 'video_frame' if VIDEO_SEQUENCE not in edges else 'video_mixed' if len(edges) > 1 else 'video_sequence'
    return method, len(batches)


def _visual_capability_reasons(model, unavailable, modality):
    image = unavailable or (None if supports_check_image(model) else '所选检查模型未接入图片读取能力，无法判断画面')
    sequence = unavailable
    if modality == 'video' and not sequence and not supports_check_video(model):
        sequence = '所选检查模型未接入视频序列读取能力，无法判断动作过程'
    return image, sequence


trace_review = None


class CanvasPostChecks:
    """Observe historical outputs without recomputing the active target or updating generation."""

    def __init__(self, db: AsyncSession, project_id: str | None):
        self.db, self.project_id = db, project_id or None
        self.checks = CanvasChecks(db, project_id)
        self.history = CanvasHistoricalContent(db, project_id)

    async def _content(self, canvas_id, card_id, target_id, check_model_id, *, quality=None, lock=False):
        canvas = await self.checks.store.get(canvas_id, lock=lock)
        context = CanvasOutputContext(CanvasDocument.model_validate(canvas.document))
        card, source = context.cards.get(card_id), context.cards.get(target_id)
        if not isinstance(card, CheckCard) or not isinstance(source, (TextContentCard, ImageContentCard, VideoContentCard)) or not any(
                edge.target_port == 'check_basis' and edge.source_card == target_id
                for edge in context.incoming.get(card_id, ())):
            raise diagnostic('CHECK_CONTENT_UNAVAILABLE', '请选择本卡直接连接的文本、图片或视频内容卡',
                             {'card_id': card_id}, blocks=['check'])
        model, reason = await self.checks.check_model(card, check_model_id)
        if isinstance(source, TextContentCard):
            content = CanvasCheckContent(card_id=source.id, text=source.text)
            if not source.text.strip():
                reason = '文本内容卡正文为空，请先填写正文'
        else:
            content = CanvasCheckContent(card_id=source.id, modality=source.type.split('.')[1], file_id=source.file_id)
            if source.uploading or not source.file_id:
                reason = '内容卡素材尚未上传完成'
        compiled = CanvasCompiledInput(card_id=source.id, revision=canvas.revision)
        if quality:
            card, focus = _quality_scope(card, content.modality, quality)
            standards = [(source, focus)]
        else:
            standards = list(applicable_requirements(context.document, card, 'post', target_id=source.id))
        if not standards:
            reason = '没有适用于内容验收的要求'
        basis = CanvasCheckBasis(target_card_id=target_id, revision=canvas.revision, model_id=None,
            parameters={}, input=compiled, basis_hash=digest([content.model_dump(), card.model_dump()]))
        if content.modality == 'text':
            items, requirements = text_product_items(compiled, unavailable=reason, canvas_id=canvas_id, standards=standards)
        else:
            items, requirements, reason = await self._visual_items(compiled, content, model, reason, generation=None,
                canvas_id=canvas_id, standards=standards, lock_files=lock)
        if quality:
            _mark_quality(items, requirements, content.modality)
        method, calls = _product_plan(content, card, items, requirements, model)
        bind_check_plan(basis, card, model, items)
        preview = CanvasContentCheckPreview(revision=canvas.revision, content=content, basis=basis, items=items,
            check_model_id=card.check_model_id, estimated_calls=calls, observation_method=method, reason=reason)
        return card, preview, requirements, model

    async def preview_content(self, canvas_id, card_id, target_id, check_model_id=None, quality=None):
        """仅返回当前可观察的内容及预计调用，不触发任务。"""
        _, preview, _, _ = await self._content(canvas_id, card_id, target_id, check_model_id, quality=quality)
        return preview

    async def run_content(self, canvas_id, card_id, target_id, request):
        """锁定画布后重读正文，复用产物验收的分组任务与报告。"""
        card, preview, requirements, model = await self._content(
            canvas_id, card_id, target_id, request.check_model_id, quality=request.quality, lock=True)
        if (preview.revision != request.expected_revision or preview.basis.basis_hash != request.basis_hash
                or request.expected_calls != (1 if request.item_id else preview.estimated_calls)):
            raise diagnostic('CHECK_BASIS_CHANGED', '内容或验收配置已变，请重新确认',
                             {'card_id': card_id}, status=409, blocks=['check'])
        selected, _ = select_check_items(preview.items, request.item_id)
        if not selected:
            raise diagnostic('CHECK_ITEM_UNAVAILABLE', preview.reason or '没有可执行的验收要求',
                             {'card_id': card_id}, blocks=['check'])
        return await self.write_product_report(canvas_id, card, preview, requirements, model, item_id=request.item_id)

    async def products(self, canvas_id: str, card_id: str) -> list[CanvasCheckProduct]:
        """仅列出直连生成目标当前正式发布的完整结果。"""
        canvas = await self.checks.store.get(canvas_id)
        _, targets = check_targets(CanvasOutputContext(CanvasDocument.model_validate(canvas.document)), card_id)
        return await self.retained_products(canvas_id, targets) if targets else []

    async def retained_products(self, canvas_id, target_ids):
        """按当前输出指向取正式结果，预览和未交付片段不改变指向。"""
        rows = await self.db.execute(select(CanvasRunNode.id, CanvasRunNode.run_id, CanvasRunNode.status,
            CanvasRunNode.result_set_id, CanvasRunNode.outputs, CanvasRun.revision).join(CanvasRun, CanvasRun.id == CanvasRunNode.run_id)
            .join(CanvasCurrentOutput, CanvasCurrentOutput.result_set_id == CanvasRunNode.result_set_id)
            .where(CanvasRunNode.canvas_id == canvas_id, CanvasRunNode.card_id.in_(target_ids),
                   CanvasCurrentOutput.canvas_id == canvas_id, CanvasCurrentOutput.card_id == CanvasRunNode.card_id)
            .order_by(CanvasRun.created_at.desc(), CanvasRun.revision.desc(), CanvasRun.id.desc()))
        return [_product(row, output, index, row.revision) for row in rows
                for index, output in enumerate(row.outputs) if is_check_product(output)]

    async def _prepare(self, canvas: GenerationCanvas, card_id: str, run_id: str, node_id: str, position: int,
                       *, check_model_id=None, lock_files=False, focus=None, quality=None):
        context = CanvasOutputContext(CanvasDocument.model_validate(canvas.document))
        node = await self.history.output_node(canvas.id, run_id, node_id, position)
        card, target_id = check_target(context, card_id, node.card_id)
        output = node.outputs[position]
        pointer = await self.db.get(CanvasCurrentOutput, (canvas.id, target_id))
        if not pointer or node.result_set_id != pointer.result_set_id:
            raise diagnostic('CHECK_BASIS_CHANGED', '请选择当前输出并重新确认',
                             {'card_id': card_id, 'node_id': node_id, 'position': position}, status=409, blocks=['check'])
        if node.status != 'succeeded' or not is_check_product(output):
            raise diagnostic('CHECK_PRODUCT_UNAVAILABLE', '请选择当前连接目标的固定产物',
                             {'card_id': card_id, 'node_id': node_id, 'position': position}, blocks=['check'])
        if quality:
            card, focus = _quality_scope(card, output['modality'], quality)
        run = await self.db.get(CanvasRun, run_id)
        model, unavailable = await self.checks.check_model(card, check_model_id)
        preview, requirements = await self.prepare_product(
            node, position, run.revision, canvas.revision, card, model, unavailable,
            standards=[(context.cards[target_id], focus)] if focus else list(
                applicable_requirements(context.document, context.cards[card_id], 'post', target_id=target_id, position=position)),
            focus=focus, lock_files=lock_files)
        return card, preview, requirements, model

    async def prepare_product(self, node, position, generated_revision, check_revision, card, model, unavailable, *,
                              standards=(), focus=None, lock_files=False):
        """Derive reports from an immutable product, with either manual or admitted check settings."""
        product = _product(node, node.outputs[position], position, generated_revision, include_text=True)
        basis = _historical_basis(node, product)
        # 单次专项只取目标产物和本次问题，不从原提示词或设计另派检查项。
        generation = None if focus else (node.basis or {}).get('card')
        observation_input = CanvasCompiledInput(card_id=node.card_id) if focus else basis.input
        if standards:
            basis.basis_hash = digest([basis.basis_hash, [(source.id, standard.model_dump(mode='json'))
                                                         for source, standard in standards]])
        if product.modality == 'text':
            items, requirements = text_product_items(observation_input, unavailable=unavailable, generation=generation,
                                                      canvas_id=node.canvas_id, standards=standards)
            reason = unavailable if items else '依据缺失：原生成依据未保留可用的明确文字要求'
        else:
            items, requirements, reason = await self._visual_items(observation_input, product, model, unavailable,
                                                                 generation=generation, canvas_id=node.canvas_id, standards=standards,
                                                                 lock_files=lock_files)
        if focus and focus.source == QUALITY_REVIEW:
            _mark_quality(items, requirements, product.modality)
        elif focus:
            item, = items
            row = requirements[item.id] if product.modality == 'text' else requirements[item.id]['requirement']
            item.label = row['origin'] = focus.source
        method, calls = _product_plan(product, card, items, requirements, model)
        bind_check_plan(basis, card, model, items)
        preview = CanvasPostCheckPreview(check_model_id=card.check_model_id, revision=check_revision, product=product, basis=basis, items=items,
                                         estimated_calls=calls, observation_method=method, reason=reason)
        return preview, requirements

    async def _visual_items(self, compiled, product, model, unavailable, *, generation, canvas_id, standards, lock_files=False):
        """Keep missing capabilities and inaccessible project files local to the affected items."""
        reason, sequence_reason = _visual_capability_reasons(model, unavailable, product.modality)
        items, requirements = visual_product_items(compiled, product.modality, reason, sequence_unavailable=sequence_reason,
                                                    generation=generation, canvas_id=canvas_id, standards=standards)
        if not items:
            return items, requirements, '依据缺失：原生成依据未保留可核对的视觉要求'
        ready = [item for item in items if item.availability == 'ready']
        if not ready:
            return items, requirements, next((item.reason for item in items if item.reason), reason)
        references = {requirements[item.id]['reference_file_id'] for item in ready}
        content = isinstance(product, CanvasCheckContent)
        files = await owned_check_files(self.db, self.project_id, (references - {None}) | {product.file_id},
            lock=lock_files, content_ref=f'{canvas_id}:{product.card_id}' if content else None)
        product_file = files.get(product.file_id)
        if content:
            for (edge, _), group in visual_check_groups(ready, requirements).items():
                if not product_file or product_file.type != product.modality:
                    failure = '内容卡素材不存在或无权读取'
                else:
                    key = product_file.storage_key
                    if product.modality == 'image':
                        readable = await load_private_image(self.db.access.storage, key)
                    elif edge == VIDEO_SEQUENCE:
                        readable = await load_private_video_sequence(self.db.access.storage, key, include_audio=False)
                    else:
                        readable = await load_private_video_frame(self.db.access.storage, key, edge)
                    if readable:
                        continue
                    failure = '内容卡素材无法读取，请检查文件、格式、容量和时长'
                unavailable_ids = {row['item_id'] for row in group}
                for item in ready:
                    if item.id in unavailable_ids:
                        item.availability, item.reason = 'unavailable', failure
            return items, requirements, None if any(item.availability == 'ready' for item in ready) else ready[0].reason
        for item in ready:
            reference = requirements[item.id]['reference_file_id']
            if not product_file or product_file.type != product.modality:
                item.availability, item.reason = 'unavailable', '当前产物文件不可用，无法判断画面'
            elif reference and (reference not in files or files[reference].type != 'image'):
                item.availability, item.reason = 'unavailable', '该项采用的对照图片不可用，无法判断外观'
        return items, requirements, reason

    async def preview(self, canvas_id: str, card_id: str, run_id: str, node_id: str, position: int,
                      check_model_id: str | None = None, quality: CanvasQualityCategory | None = None) -> CanvasPostCheckPreview:
        """Show the current product and estimated calls without executing a model."""
        canvas = await self.checks.store.get(canvas_id)
        _, preview, _, _ = await self._prepare(canvas, card_id, run_id, node_id, position, check_model_id=check_model_id, quality=quality)
        return preview

    async def run(self, canvas_id: str, card_id: str, run_id: str, node_id: str, position: int,
                  request: CanvasPostCheckRequest) -> CanvasCheckReportRead:
        """Freeze one selected current product and admit grouped observations."""
        canvas = await self.checks.store.get(canvas_id, lock=True)
        target = {'card_id': card_id, 'node_id': node_id, 'position': position}
        if canvas.revision != request.expected_revision:
            raise diagnostic('CHECK_BASIS_CHANGED', '验收卡修订已变，请重新确认产物', target, status=409, blocks=['check'])
        card, preview, requirements, model = await self._prepare(
            canvas, card_id, run_id, node_id, position, check_model_id=request.check_model_id, lock_files=True, quality=request.quality)
        if preview.basis.basis_hash != request.basis_hash:
            raise diagnostic('CHECK_BASIS_CHANGED', '产物版本与检查依据不一致', target, status=409, blocks=['check'])
        if request.item_id is not None and not any(item.id == request.item_id and item.availability == 'ready'
                                                   for item in preview.items):
            raise diagnostic('CHECK_ITEM_UNAVAILABLE', '所选检查项不可执行', target, blocks=['check'])
        expected_calls = 1 if request.item_id is not None else preview.estimated_calls
        if expected_calls != request.expected_calls:
            raise diagnostic('CHECK_ESTIMATE_CHANGED', '预计调用次数已变化，请重新确认', target, status=409, blocks=['check'])
        return await self.write_product_report(canvas_id, card, preview, requirements, model, item_id=request.item_id)

    async def write_product_report(self, canvas_id, card, preview, requirements, model, *, item_id=None, report_id=None):
        """Create a fixed product report and admit its grouped tasks atomically."""
        selected, omitted = select_check_items(preview.items, item_id)
        if not preview.items:
            omitted.append(CanvasCheckOmission(item_id=PRODUCT_TEXT_CATEGORY, label=PRODUCT_TEXT_LABEL,
                source_card_id=preview.basis.target_card_id, status='unavailable', reason=preview.reason))
        retained = [item for item in preview.items if (item.standard or item.label == QUALITY_REVIEW)
                    and item.enabled and item.availability == 'unavailable']
        content = preview.content if isinstance(preview, CanvasContentCheckPreview) else None
        product = None if content else preview.product
        report = CanvasCheckReportRead(id=report_id or uuid4().hex, check_card_id=card.id, created_at=datetime.now(UTC),
            scope='item' if item_id is not None else 'all', basis=preview.basis, product=product, content=content,
            items=selected if item_id else selected + retained, results=[], omitted=omitted, check_model_id=card.check_model_id,
            configuration=check_configuration(card, product=True),
            enabled_item_ids=[item.id for item in preview.items if item.enabled])
        tasks = {}
        if selected and model and (content or product).modality == 'text':
            for _, group in _product_groups(content or product, selected, requirements, model):
                task = await TaskService(self.db).submit(kind='canvas_check', project_id=self.project_id,
                    target_type=CHECK_REPORT_TARGET, target_id=report.id, title=PRODUCT_TEXT_LABEL,
                    provider_id=model.provider_id, expected_target_version=preview.revision, snapshot={
                        'check_category': PRODUCT_TEXT_CATEGORY, 'execution_config': model.model_dump(mode='json'),
                        'observation': {
                            'requirements': group,
                            'output_text': content.text if content else product.text,
                            'incomplete': product is not None and product.generation_status != 'succeeded',
                        },
                    })
                tasks.update((row['item_id'], task.id) for row in group)
        elif selected and model:
            tasks = await self._submit_visual(report, selected, requirements, model, preview.revision)
        report.executions = [CanvasCheckExecution(item_id=item.id, status='queued') for item in selected if item.id in tasks]
        return await persist_check_report(self.db, canvas_id, report, tasks)


    async def _submit_visual(self, report, selected, observations, model, revision):
        """Store actual file identities and a private model route before Worker reads bytes."""
        product = report.content or report.product
        tasks = {}
        for (edge, reference_id), requirements in _product_groups(product, selected, observations, model):
            inputs = [('check_product', 0, product.file_id)]
            if reference_id:
                inputs.append(('check_reference', 0, reference_id))
            observation = {'file_id': product.file_id, 'modality': product.modality, 'frame_edge': edge,
                           'reference_file_id': reference_id, 'requirements': requirements,
                           'incomplete': report.product is not None and product.generation_status != 'succeeded'}
            category, title = VISUAL_PRODUCT_CHECK, VISUAL_PRODUCT_LABEL
            if edge == VIDEO_SEQUENCE:
                category, title = VIDEO_PRODUCT_CHECK, VIDEO_PRODUCT_LABEL
                observation['sampling_fps'] = VIDEO_SAMPLE_FPS
            with trace_review(report, product) if trace_review else nullcontext():
                task = await TaskService(self.db).submit(kind='canvas_check', project_id=self.project_id,
                    target_type=CHECK_REPORT_TARGET, target_id=report.id, title=title,
                    provider_id=model.provider_id, expected_target_version=revision, snapshot={
                        'check_category': category, 'execution_config': model.model_dump(mode='json'),
                        'observation': observation,
                    }, inputs=inputs)
            tasks.update((row['item_id'], task.id) for row in requirements)
        return tasks

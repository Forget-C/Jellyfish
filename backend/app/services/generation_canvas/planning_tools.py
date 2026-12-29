"""把当前会话范围内的创作请求转换成画布协议可核对的预演。"""

import asyncio
import json
from copy import copy
from dataclasses import dataclass
from uuid import uuid4

from fastapi import HTTPException
from langchain_core.messages import ToolMessage
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.schemas.canvas_checks import CanvasCheckReportRead
from app.schemas.canvas_assistant import CanvasAssistantReadContext
from app.schemas.canvas_assistant_edit import (
    CanvasAssistantEditGroup, CanvasAssistantProposal, CanvasAssistantProposalIssue, PromptDraftPreview, ProposedCanvasBatchGroup,
)
from app.schemas.canvas_assistant_structure import AddCanvasCardTarget, AddModelCard
from app.schemas.canvas_edit_intents import CanvasEditIntent, ModelPromptSegmentEdit, VideoDurationEdit
from app.schemas.generation_canvas import CanvasCompiledInput, CanvasDocument, CanvasRead, VideoModelCard
from app.services.chat.execution_budget import AttemptBudget, AttemptUsage
from app.services.generation_canvas.assistant_execution import start_canvas_read
from app.services.generation_canvas.assistant_context import (
    CanvasReadOptions, context_page, filter_context_cards, prioritize_context_cards,
)
from app.services.generation_canvas.assistant_edits import CanvasAssistantEditDraft
from app.services.generation_canvas.assistant_preview_budget import (
    PREVIEW_ATTEMPT_LIMIT, CanvasPreviewAttempts, PreviewHistory, StoppedPreview, auxiliary_preview_scope, preview_fingerprint,
)
from app.services.generation_canvas.model_options import default_video_option, get_canvas_model_option
from app.services.generation_canvas.catalog import canvas_catalog
from app.services.generation_canvas.edits import (
    CanvasEditGroupPreview, CanvasEditPreview, canvas_edits, project_canvas_edit_group,
)
from app.services.generation_canvas.errors import CanvasDomainError, diagnostic
from app.services.generation_canvas.generation_inputs import canvas_generation_inputs
from app.services.generation_canvas.lifecycle import canvas_lifecycle, free_canvas_lifecycle


trace_prompt_preview = None


class CanvasPlanningPreview(BaseModel):
    """服务端保存的预演及面向对话的摘要。"""

    model_config = ConfigDict(frozen=True)
    preview_id: str | None = None
    plan: CanvasEditPreview | None = None
    proposal: CanvasAssistantProposal | None = None
    issues: tuple[CanvasAssistantProposalIssue, ...] = ()
    reused_cards: tuple[str, ...] = ()
    attempt_state: dict[str, StoppedPreview | PreviewHistory | AttemptUsage] = Field(default_factory=dict)
    preview_attempts: tuple[dict, ...] = ()

    def tool_result(self) -> dict:
        """模型只读所见差异摘要及预演身份，完整计划留在业务侧。"""
        return self.model_dump(mode='json', exclude={'plan', 'attempt_state'})

    def video_creations(self) -> list[dict]:
        """Project the titles, local references and effective seconds of proposed new video cards."""
        edits = [edit for group in ((self.proposal.groups or []) if self.proposal else []) for edit in group.edits]
        seconds = {edit.card_id: int(edit.after) for edit in edits if isinstance(edit.target, VideoDurationEdit) and edit.after.isdecimal()}
        return [{'reference': edit.origin_reference, 'title': edit.card_name, 'seconds': seconds.get(edit.card_id)}
                for edit in edits if isinstance(edit.target, AddCanvasCardTarget) and isinstance(edit.target.card, AddModelCard)
                and edit.target.card.modality == 'video']


@dataclass(frozen=True)
class _PlanningSnapshot:
    result: CanvasPlanningPreview
    candidates: dict[str, CanvasDocument]


def _report_summary(report: CanvasCheckReportRead, card_id: str, targets: list[str]) -> dict[str, object]:
    """只在原验收卡和两侧均为本轮目标时提供接缝明细，避免借用材料扩大历史范围。"""
    fields = {'outcome', 'message', 'boundary'}
    summary: dict[str, object] = {'report_id': report.id, 'run_id': report.product.run_id if report.product else None,
               'position': report.product.position if report.product else None,
               'checks': [item.label for item in report.items]}
    if (report.joint_products and card_id == report.check_card_id
            and all(product.source.card_id in targets for product in report.joint_products)):
        summary['joint_products'] = [product.model_dump(mode='json', include={
            'source', 'run_id', 'node_id', 'position', 'revision', 'file_id', 'result_set_id',
        }) for product in report.joint_products]
        summary['requirements'] = [item.requirement for item in report.items]
        fields.update({'item_id', 'observed_media'})
    return {**summary, 'results': [item.model_dump(mode='json', include=fields) for item in report.results]}


class CanvasPlanningTools:
    """创作工具由已授权的会话组装，其中的项目、画布和目标范围由宿主固定。"""

    def __init__(self, sessions: async_sessionmaker[AsyncSession], project_id: str | None, canvas_id: str,
                 context: CanvasAssistantReadContext, planner: CanvasAssistantEditDraft, *, draft: bool = False, access=None):
        project_id = project_id or None
        if (planner.visible_document.id != canvas_id or planner.visible_document.project_id != project_id
                or (draft and project_id is not None)):
            raise ValueError('预演上下文与当前画布不符')
        self.access = access
        self.sessions = sessions
        self.project_id = project_id
        self.canvas_id = canvas_id
        self.context = context
        self.planner = planner
        self.draft = draft
        self.latest = CanvasPlanningPreview()
        self._question_preview: CanvasPlanningPreview | None = None
        self._previews: dict[str, _PlanningSnapshot] = {}
        self._preview_lock = asyncio.Lock()

    async def _current(self, db: AsyncSession) -> CanvasRead:
        if not self.draft:
            return await canvas_lifecycle(db, self.project_id).read(self.canvas_id)
        current = await free_canvas_lifecycle(db).read_free_draft(self.canvas_id)
        if current.revision >= 0:
            raise diagnostic('REVISION_CONFLICT', '草稿已保存，请重新读取', {'canvas_id': self.canvas_id}, status=409)
        return current.model_copy(update={'revision': 0, 'document': self.planner.visible_document})

    async def check_read_access(self) -> None:
        """Recheck canvas access and draft validity before exposing the frozen snapshot."""
        async with self.sessions() as db:
            if self.draft:
                await self._current(db)
            else:
                await canvas_lifecycle(db, self.project_id).ensure_access(self.canvas_id)

    async def production_details(self, cards, options: CanvasReadOptions):
        """只读取当前制作目标的公开模型能力。"""
        from app.services.generation_canvas.checks import CanvasChecks
        from app.services.generation_canvas.output_resolution import CanvasOutputContext
        from app.services.generation_canvas.runtime import CanvasRuntime
        from app.services.generation_canvas.runs import canvas_check_runs
        enriched = []
        async with self.sessions() as db:
            snapshot = None
            checks = any(card['type'] == 'review.check' for card in cards)
            context = CanvasOutputContext(self.planner.visible_document) if checks else None
            if (options.include_history or checks) and not self.draft:
                snapshot = await CanvasRuntime(db, self.project_id).snapshot(self.canvas_id)
            for card in cards:
                card_id = card['id']
                if self.context.production_context.get(card['id'], {}).get('kind') == 'production' and card.get('model_id'):
                    option = await get_canvas_model_option(db, card['model_id'])
                    card = {**card, 'production_model': option.model_dump(mode='json', exclude_none=True)}
                if card['type'] == 'review.check':
                    outputs = context.resolve_outputs(card['id'], model_outputs=snapshot.current_outputs if snapshot else {})
                    card = {**card, 'check_candidates': [row.model_dump(mode='json', include={'source', 'token', 'available'})
                                                          for row in outputs if row.source.card_id in self.planner.readable_card_ids]}
                    if snapshot and options.include_history and card['id'] in self.context.target_card_ids:
                        runs = canvas_check_runs(db, self.project_id)
                        plans = []
                        unavailable = []
                        for stage in ('pre', 'post'):
                            entries = await runs.preview_batch(self.canvas_id, card['id'], stage, None)
                            plans.extend({'stage': stage, **row.model_dump(mode='json', exclude={'basis', 'items'}),
                                          'requirements': [item.requirement for item in row.items if item.enabled]}
                                         for row in entries if not row.reason and row.basis)
                            unavailable.extend({'stage': stage, 'target_card_id': row.target_card_id,
                                                'reason': row.reason, 'materials': [item.token for item in row.materials]}
                                               for row in entries if row.reason)
                        card['check_plans'] = plans
                        if unavailable:
                            card['check_unavailable'] = unavailable
                if snapshot and options.include_history and card['type'].startswith('model.') and card['id'] in self.context.target_card_ids:
                    runs = [{'run_id': run.id, 'node_id': node.id, 'status': node.status, 'result_set_id': node.result_set_id,
                             'outputs': [dict(position=index, **output.model_dump(
                                 mode='json', include={'source', 'file_id', 'text', 'modality'}))
                                         for index, output in enumerate(node.outputs)]}
                            for run in reversed(snapshot.runs) for node in run.nodes if node.card_id == card['id']]
                    card = {**card, 'recent_runs': runs[:3]}
                if (snapshot and options.include_history and card['id'] in self.context.target_card_ids
                        and (card['type'].startswith('model.') or card['type'] == 'review.check')):
                    reports = await CanvasChecks(db, self.project_id).reports(self.canvas_id, card['id'])
                    card = {**card, 'recent_reports': [
                        _report_summary(report, card_id, self.context.target_card_ids) for report in reports[:3]]}
                enriched.append(card)
        return enriched

    async def read(self, options: CanvasReadOptions | None = None, *, source='text') -> dict:
        """Read the filtered snapshot and the catalog for this canvas kind."""
        await self.check_read_access()
        options = options or CanvasReadOptions()
        if options.outside_selection(self.context):
            return {'status': 'forbidden'}
        if self.access:
            await start_canvas_read(self.access, options, source=source)
        catalog = canvas_catalog(kind='scene' if self.project_id else 'free')
        ordered = prioritize_context_cards(self.context, self.planner.user_request)
        cards = filter_context_cards(ordered, self.context.display_titles, **options.filters())
        page = context_page(self.context, cards, offset=options.offset, limit=options.limit, options=options)
        if options.view == 'detail':
            self.planner.observed_basis_ids.update(card['id'] for card in page['cards'])
            if self.context.production_context or options.include_history or any(card['type'] == 'review.check' for card in page['cards']):
                page['cards'] = await self.production_details(page['cards'], options)
        return {**page, 'catalog': [{'type': card.type, 'title': card.title} for card in catalog.cards]}

    async def restore_question_preview(self) -> None:
        """Carry prior valid edits across an answer with current source guards."""
        async with self.sessions() as db:
            await self.revalidate_preview(db, await self._current(db))

    async def revalidate_preview(self, db: AsyncSession, current: CanvasRead) -> None:
        """Recheck each frozen group against current values without regenerating the edits."""
        self._question_preview = self.latest
        if self.latest.plan is None:
            return
        approved, summaries, candidates, issues = [], [], {}, list(self.latest.issues)
        await self._preserve_question_groups(db, current, approved, summaries, candidates, issues)
        self.latest = self._result(current, approved, summaries, candidates, issues, self.latest.reused_cards)

    async def _preserve_question_groups(self, db, current, approved, summaries, candidates, issues, *, attempts=None):
        previous = self._question_preview
        if attempts is not None and self.latest.issues:
            previous = self.latest
        if not previous or not previous.plan or not previous.proposal:
            return
        occupied = {group.id for group in approved}
        paths = {change.path for group in approved for change in group.differences}
        for summary, checked in zip(previous.proposal.groups or (), previous.plan.groups, strict=True):
            if attempts is not None and attempts.overlaps(summary):
                continue
            if any(
                path[:len(change.path)] == change.path or change.path[:len(path)] == path
                for path in paths for change in checked.differences
            ):
                continue
            try:
                candidate = project_canvas_edit_group(current.document, checked)
                try:
                    await self._validate_durations(db, candidate, summary)
                except CanvasDomainError as exc:
                    raise diagnostic('INVALID_EDIT_VALUE', '原预演的模型或有效时长已变化，请重新核对。', {}) from exc
            except HTTPException as exc:
                if not isinstance(exc, CanvasDomainError) and exc.status_code != 404:
                    raise
                message = exc.detail['message'] if isinstance(exc, CanvasDomainError) else '预演所选模型已不可用。'
                issues.append(CanvasAssistantProposalIssue(
                    group=int(summary.id) if summary.id.isdecimal() else None, message=message))
                continue
            group_id = summary.id if summary.id not in occupied else uuid4().hex
            occupied.add(group_id)
            approved.append(checked.model_copy(update={'id': group_id}))
            summaries.append(summary.model_copy(update={'id': group_id}))
            candidates[group_id] = candidate

    def _result(self, current, approved, summaries, candidates, issues, reused, *,
                attempt_state=None, preview_attempts=()) -> CanvasPlanningPreview:
        preview_id = uuid4().hex if approved else None
        result = CanvasPlanningPreview(
            preview_id=preview_id, issues=tuple(issues), reused_cards=tuple(sorted(reused)),
            attempt_state=self.latest.attempt_state if attempt_state is None else attempt_state,
            preview_attempts=preview_attempts,
            plan=CanvasEditPreview(canvas_id=self.canvas_id, revision=current.revision, groups=tuple(approved))
                 if approved else None,
            proposal=CanvasAssistantProposal(**summaries[0].edits[0].model_dump(), groups=summaries)
                     if summaries else None,
        )
        if preview_id:
            self._previews[preview_id] = _PlanningSnapshot(result.model_copy(deep=True), candidates)
        return result

    async def preview(self, groups: list[ProposedCanvasBatchGroup | dict]) -> CanvasPlanningPreview:
        """Serialize attempts so parallel tools share one allowance for each problem."""
        async with self._preview_lock:
            result = await self._preview(groups)
            if trace_prompt_preview and result.proposal:
                trace_prompt_preview(result.proposal.groups or ())
            return result

    async def _preview(self, groups: list[ProposedCanvasBatchGroup | dict]) -> CanvasPlanningPreview:
        attempts = CanvasPreviewAttempts(groups, self.latest.attempt_state)
        attempts.reassess(self.planner.observed_basis_ids)
        blocked = attempts.blocked()
        draft = copy(self.planner)
        draft.proposal = None
        draft.reused_cards = set()
        if self.draft:
            draft.saved_cards = {card.id: card for card in draft.visible_document.cards if card.id in draft.cards}
        approved: list[CanvasEditGroupPreview] = []
        summaries = []
        candidates = {}
        async with self.sessions() as db:
            current = await self._current(db)
            draft.video_inputs = await canvas_generation_inputs(db, self.project_id).video_reference_context(
                draft.visible_document, draft.readable_card_ids | draft.cards.keys(),
                expected_revision=None if self.draft else current.revision,
            )
            default = await default_video_option(db)
            if default and default.capability:
                draft.default_video_model_id = default.id
                draft.video_inputs[1][default.id] = default.capability
            exhausted = attempts.exhausted_issues(blocked, attempts.budget.usage)
            proposed = (draft.preview_batch(groups, alternatives=not self.draft, blocked=exhausted)
                        if 0 not in blocked else None)
            issues = exhausted if 0 in blocked else draft.proposal_issues
            if _changed_cards(draft.visible_document, current.document, draft.reused_cards):
                issues.append(CanvasAssistantProposalIssue(message='沿用的卡片已变化，请重新读取后核对'))
            for group in (proposed.groups if proposed else None) or ():
                try:
                    checked = await self._check_group(db, current, group)
                    if checked.differences:
                        candidates[group.id] = project_canvas_edit_group(current.document, checked)
                except CanvasDomainError as exc:
                    issues.append(CanvasAssistantProposalIssue(group=int(group.id), message=exc.detail['message']))
                    continue
                if checked.differences:
                    approved.append(checked)
                    summaries.append(group)
            if self.latest.proposal:
                attempts.mark_regressions(issues, self.latest.proposal.groups or ())
            reported = attempts.record(issues, blocked, draft.detail_gaps)
            await self._preserve_question_groups(db, current, approved, summaries, candidates, issues, attempts=attempts)
        self.latest = self._result(current, approved, summaries, candidates, issues, draft.reused_cards,
                                   attempt_state=attempts.budget.usage, preview_attempts=reported)
        return self.latest

    async def auxiliary_preview(self, call, invoke):
        """Limit structural and layout preview failures in the same durable ledger."""
        async with self._preview_lock:
            name, arguments = call['name'], call['args']
            scope = auxiliary_preview_scope(name, arguments)
            budget = AttemptBudget(PREVIEW_ATTEMPT_LIMIT, self.latest.attempt_state)
            if budget.blocked(scope):
                issue = CanvasPreviewAttempts.exhausted_issues({0: scope}, budget.usage)[0].message
            else:
                result = await invoke()
                if not isinstance(result, ToolMessage):
                    return result
                if result.status == 'error':
                    issue = str(result.content)
                else:
                    try:
                        contents = json.loads(result.content)
                    except (TypeError, ValueError):
                        return result
                    issues = contents.get('proposal_issues') if isinstance(contents, dict) else None
                    if not issues:
                        return result
                    issue = '；'.join(item['message'] for item in issues)
                budget.spend(scope, fingerprint=preview_fingerprint(arguments, issue))
            receipt = {'scope': scope, 'group': None, **budget.report(scope)}
            self.latest = self.latest.model_copy(update={
                'attempt_state': budget.usage, 'preview_attempts': (receipt,),
            })
            return ToolMessage(status='error', name=name, tool_call_id=call['id'],
                               content=json.dumps({'issues': [issue], 'preview_attempts': [receipt]}, ensure_ascii=False))

    async def _check_group(self, db: AsyncSession, current: CanvasRead,
                           group: CanvasAssistantEditGroup) -> CanvasEditGroupPreview:
        intents = [
            CanvasEditIntent(edit.card_id, edit.target, edit.before, edit.after, edit.copy_of, edit.impact_fingerprint)
            for edit in group.edits
        ]
        checked = await canvas_edits(db, self.project_id).preview_visible_group(
            self.planner.visible_document, group.id, intents,
            expected_revision=None if self.draft else current.revision,
        )

        if any(isinstance(edit.target, VideoDurationEdit) for edit in group.edits):
            await self._validate_durations(db, project_canvas_edit_group(current.document, checked), group)
        previewed = set()
        for edit in group.edits:
            if not isinstance(edit.target, ModelPromptSegmentEdit) or edit.card_id in previewed:
                continue
            previewed.add(edit.card_id)
            candidate = project_canvas_edit_group(current.document, checked)
            card = next(item for item in candidate.cards if item.id == edit.card_id)
            compiled = await canvas_generation_inputs(db, self.project_id).compile_document(
                candidate, card.id, draft=self.draft, expected_revision=current.revision)
            uses = {}
            for binding in card.input_bindings:
                if any(output.source == binding.source for output in compiled.media):
                    uses.setdefault(binding.source.card_id, []).append(binding.input_port)
            from app.services.generation_canvas.prompt_basis import production_scope
            scope = production_scope(candidate, [card.id], '').get(card.id, {})
            edit.prompt_preview = PromptDraftPreview(
                shot_card_id=scope.get('shot_card_id'), segment_index=scope.get('segment_index'), segment_count=scope.get('segment_count'),
                text=compiled.text, model_id=card.model_id, parameters=card.config.model_dump(exclude_none=True),
                uses=uses, diagnostics=[issue.message for issue in compiled.diagnostics],
            )
        return checked

    async def _validate_durations(self, db, document, group):
        """Validate the effective reference mode after all edits in the group are projected."""
        ids = {edit.card_id for edit in group.edits if isinstance(edit.target, VideoDurationEdit)}
        for card in document.cards:
            if card.id not in ids or not isinstance(card, VideoModelCard):
                continue
            if not card.model_id and not self.planner.writing_shot_plan:
                continue
            option = await get_canvas_model_option(db, card.model_id) if card.model_id else None
            if not option or not option.capability:
                raise diagnostic('INVALID_EDIT_VALUE', '视频模型不可用，先保留分镜预计时长。', {'card_id': card.id})
            compiled = await canvas_generation_inputs(db, self.project_id).compile_document(
                document, card.id, draft=self.draft)
            for issue in compiled.diagnostics:
                if issue.target.get('path') == ['config', 'seconds']:
                    raise diagnostic('INVALID_EDIT_VALUE', f'请核对所选模型的有效时长（{issue.message}）。', {'card_id': card.id})

    def get_preview(self, preview_id: str) -> CanvasPlanningPreview | None:
        """只能从同一会话工具的可信预演记录取得待送审计划。"""
        selected = self._previews.get(preview_id)
        return selected.result.model_copy(deep=True) if selected else None

    async def project_trusted_proposal(self, db: AsyncSession,
                                       proposal: CanvasAssistantProposal) -> CanvasPlanningPreview:
        """Lower an already scoped special preview or field revision to the same domain plan."""
        current = await self._current(db)
        groups = []
        summaries = []
        candidates = {}
        issues = []
        for group in proposal.groups or ():
            try:
                checked = await self._check_group(db, current, group)
                if checked.differences:
                    candidates[group.id] = project_canvas_edit_group(current.document, checked)
                    groups.append(checked)
                    summaries.append(group)
            except CanvasDomainError as exc:
                issues.append(CanvasAssistantProposalIssue(group=int(group.id) if group.id.isdecimal() else None,
                                                           message=exc.detail['message']))
        if groups:
            preview_id = uuid4().hex
            resolved = CanvasAssistantProposal(**summaries[0].edits[0].model_dump(), groups=summaries)
            result = CanvasPlanningPreview(
                preview_id=preview_id, proposal=resolved, issues=tuple(issues),
                attempt_state=self.latest.attempt_state,
                plan=CanvasEditPreview(canvas_id=self.canvas_id, revision=current.revision, groups=tuple(groups)),
            )
            self._previews[preview_id] = _PlanningSnapshot(result.model_copy(deep=True), candidates)
        else:
            result = CanvasPlanningPreview(issues=tuple(issues), attempt_state=self.latest.attempt_state)
        self.latest = result
        return result

    async def inspect_inputs(self, card_id: str, *, group_id: str | None = None,
                             preview_id: str | None = None) -> CanvasCompiledInput:
        """核对所见或指定预演组的实际正文和素材，不创建运行或生成凭据。"""
        async with self.sessions() as db:
            current = await self._current(db)
            document = self.planner.visible_document
            if group_id is None:
                if card_id not in {card['id'] for card in self.context.cards}:
                    raise HTTPException(404, '当前范围未包含此卡片')
            else:
                selected = self._previews.get(preview_id or self.latest.preview_id)
                document = selected.candidates.get(group_id) if selected else None
                if document is None or (card_id not in {card['id'] for card in self.context.cards}
                                        and not any(edit.card_id == card_id for group in selected.result.proposal.groups
                                                    if group.id == group_id for edit in group.edits)):
                    raise HTTPException(404, '此预演组未包含可核对的目标')
                if selected.result.plan.revision != current.revision:
                    raise diagnostic('REVISION_CONFLICT', '画布已变化，请重新预演', {'canvas_id': self.canvas_id}, status=409)
            return await canvas_generation_inputs(db, self.project_id).compile_document(
                document, card_id, draft=self.draft, expected_revision=current.revision,
            )


def _changed_cards(visible: CanvasDocument, current: CanvasDocument, affected: set[str]) -> bool:
    before_cards = {card.id: card for card in visible.cards}
    current_cards = {card.id: card for card in current.cards}
    return any(before_cards.get(key) != current_cards.get(key) for key in affected)

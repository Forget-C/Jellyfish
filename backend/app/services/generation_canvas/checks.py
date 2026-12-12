"""读取模型生成依据和执行显式检查；检查报告独立于生成任务。"""
from datetime import UTC, datetime
from uuid import uuid4

from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts.generation import FrozenGenerationConfig
from app.core.contracts.task import TERMINAL_TASK_STATUSES, TaskStatus
from app.models.generation_canvas import CanvasCheckReport, GenerationCanvas
from app.models.llm import Model, ModelCategoryKey, ModelSettings, Provider
from app.models.task import Task
from app.schemas.canvas_checks import (
    CanvasCheckBasis, CanvasCheckCategory, CanvasCheckItem, CanvasCheckConfiguration, CanvasCheckExecution, CanvasCheckPreview, CanvasCheckReportRead, CanvasCheckRequest, CanvasCheckResult,
)
from app.schemas.generation_canvas import CheckCard, CanvasDocument, ModelCard, TextModelCard
from app.services.generation_canvas.check_requirements import estimate_calls, requirement_items
from app.services.generation_canvas.check_duration import DURATION_CATEGORY
from app.services.generation_canvas.check_media import owned_check_files
from app.services.generation_canvas.check_models import supports_check_image, supports_check_text
from app.services.generation_canvas.check_reference_media import REFERENCE_CATEGORY, reference_checks
from app.services.generation_canvas.check_selection import check_items, describe_category, initial_check_categories, select_check_items
from app.services.generation_canvas.check_sound_capability import SOUND_CAPABILITY_CATEGORY
from app.services.generation_canvas.current_state import CanvasCurrentState
from app.services.generation_canvas.errors import diagnostic
from app.services.generation_canvas.execution_basis import CanvasBasis, digest
from app.services.generation_canvas.output_resolution import CanvasOutputContext
from app.services.generation_canvas.store import CanvasStore
from app.services.llm.provider_resolver import resolve_provider_config_from_provider
from app.services.llm.task_execution import freeze_generation_config
from app.services.task_service import TaskService

CHECK_REPORT_TARGET = 'canvas_check_report'


_TEXT_PARAMETERS = ('temperature', 'max_tokens', 'max_completion_tokens', 'top_p',
                    'frequency_penalty', 'presence_penalty', 'seed')


def public_check_basis(basis: CanvasBasis) -> CanvasCheckBasis:
    """投影可核对参数和输入；模型供应商路由、密钥和执行配置不进入报告。"""
    parameters = basis.video_parameters() if basis.card.type == 'model.video' else basis.card.config.model_dump()
    if isinstance(basis.card, TextModelCard):
        params = basis.public_basis['model'].get('params') or {}
        parameters.update({key: params[key] for key in _TEXT_PARAMETERS
                           if key in params and type(params[key]) in (int, float)})
    data = {
        'target_card_id': basis.card.id, 'revision': basis.compiled.revision,
        'model_id': basis.card.model_id, 'parameters': parameters,
        'capability': basis.capability.model_dump() if basis.capability else None,
        'input': basis.compiled.model_dump(mode='json'),
        'observed_model_inputs': basis.observed_model_inputs(),
    }
    return CanvasCheckBasis(**data, basis_hash=digest(data))


def check_configuration(card: CheckCard, *, product: bool = False) -> CanvasCheckConfiguration:
    """Freeze the public scope controls independently of the observation and model route."""
    return CanvasCheckConfiguration(
        categories=card.post_check_categories if product else card.enabled_categories,
        disabled_items=[item for item in card.disabled_items if item.startswith('R') == product],
        scope_notes={} if product else card.scope_notes,
        auto_post_check=False if product else None,
    )


def bind_check_plan(basis, card, model, items):
    """同一生成依据更换验收模型、能力或可用检查项也需重新核对。"""
    basis.basis_hash = digest([basis.basis_hash, card.check_model_id, model.model_dump(mode='json') if model else None,
                               [item.model_dump(mode='json') for item in items]])


def _rule_rechecks(report: CanvasCheckReportRead) -> list[str]:
    """Known rule results can be recomputed without a worker task."""
    concluded = {row.item_id for row in report.results}
    return [item.id for item in report.items if item.id in concluded and not report.product
            and item.category in (DURATION_CATEGORY, SOUND_CAPABILITY_CATEGORY)]


def check_targets(context: CanvasOutputContext, card_id: str) -> tuple[CheckCard, list[str]]:
    """只读取当前画布的直接观察连线，不沿生成输入或镜头归属扩展目标。"""
    card = context.cards.get(card_id)
    if isinstance(card, ModelCard):
        return CheckCard(id=card.id, enabled_categories=['input', *initial_check_categories()]), [card.id]
    if not isinstance(card, CheckCard):
        raise diagnostic('CHECK_CARD_NOT_FOUND', '验收卡不存在', {'card_id': card_id}, status=404, blocks=['check'])
    return card, [edge.source_card for edge in context.incoming.get(card_id, ()) if edge.target_port == 'check_basis']


def check_target(context: CanvasOutputContext, card_id: str, target_card_id: str | None = None) -> tuple[CheckCard, str | None]:
    """单目标可沿用原选择。多个目标时禁止按连线顺序猜测本次检查对象。"""
    card, targets = check_targets(context, card_id)
    if target_card_id is not None and target_card_id not in targets:
        raise diagnostic('INVALID_CHECK_TARGET', '请选择当前验收卡直接连接的生成目标',
                         {'card_id': card_id, 'target_card_id': target_card_id}, blocks=['check'])
    return card, target_card_id or (targets[0] if len(targets) == 1 else None)


def changed_check_connections(previous: CanvasDocument, current: CanvasDocument) -> dict[str, str]:
    """Find removed or replaced observation edges, retaining their original targets."""
    before = {edge.target_card: (edge.id, edge.source_card) for edge in previous.edges if edge.target_port == 'check_basis'}
    after = {edge.target_card: (edge.id, edge.source_card) for edge in current.edges if edge.target_port == 'check_basis'}
    return {card_id: target for card_id, (edge_id, target) in before.items() if after.get(card_id) != (edge_id, target)}


async def persist_check_report(db: AsyncSession, canvas_id: str, report: CanvasCheckReportRead, tasks: dict[str, str]):
    """Publish the fixed public report and its private task index in the admission transaction."""
    report.recheck_item_ids = _rule_rechecks(report)
    stored = report.model_dump(mode='json')
    if report.joint_products:
        stored['_joint_targets'] = {product.source.card_id: True for product in report.joint_products}
    if tasks:
        stored['_tasks'] = tasks
    db.add(CanvasCheckReport(id=report.id, canvas_id=canvas_id, check_card_id=report.check_card_id,
                             created_at=report.created_at.replace(tzinfo=None), report=stored))
    await db.flush()
    return report


class CanvasChecks:
    """与画布保存使用相同项目边界，规则执行与报告写入处于同一事务。"""

    def __init__(self, db: AsyncSession, project_id: str | None):
        self.db, self.project_id = db, project_id or None
        self.store = CanvasStore(db, project_id)
        self.current = CanvasCurrentState(db, project_id)

    async def _basis(self, canvas: GenerationCanvas, card_id: str, target_card_id: str | None = None, *, lock_config: bool = False):
        context = CanvasOutputContext(CanvasDocument.model_validate(canvas.document))
        card, target_id = check_target(context, card_id, target_card_id)
        if target_id is None or not isinstance(context.cards.get(target_id), ModelCard):
            return card, None, context.document
        outputs = await self.current.current_outputs(canvas, context=context)
        # 生成前只读取待提交输入，但不可把失效的明确产物引用扩大为整卡要求。
        available = [row.source for row in outputs.get(target_id, ()) if row.available]
        card = card.model_copy(update={'acceptance_requirements': [
            item for item in card.acceptance_requirements if not item.document or all(
                part.source in available for part in item.document.segments if part.kind == 'reference')
        ]})
        basis = await self.current.current_basis(canvas, target_id, outputs, lock_config=lock_config, context=context)
        return card, basis, context.document

    async def check_model(self, card: CheckCard, override: str | None = None) -> tuple[FrozenGenerationConfig | None, str | None]:
        """只在本次解析出的验收卡副本上固定单次选择、卡片配置或独立默认值。"""
        card.check_model_id = override or card.check_model_id
        if not card.check_model_id:
            settings = await self.db.get(ModelSettings, 1)
            card.check_model_id = settings.default_check_model_id if settings else None
        if not card.check_model_id:
            return None, '请选择独立的文字检查模型'
        # One consistent read avoids locking two different models in opposite order across canvases.
        selected = (await self.db.execute(select(Model, Provider).outerjoin(Provider, Model.provider_id == Provider.id)
            .where(Model.id == card.check_model_id).execution_options(populate_existing=True))).one_or_none()
        if selected is None or selected.Model.category != ModelCategoryKey.text:
            return None, '所选检查模型不存在或不支持文字检查'
        model, provider = selected
        if provider is not None:
            try:
                config = resolve_provider_config_from_provider(provider=provider, category=ModelCategoryKey.text)
                frozen = freeze_generation_config(model, provider, config)
                if not supports_check_text(frozen):
                    return None, '所选检查模型不支持文字输入或文字结论'
                return frozen, None
            except (HTTPException, ValidationError):
                pass
        return None, '所选检查模型的供应商配置不可用'

    async def _items(self, document, basis, public, card, check_model, model_reason, *, lock_files=False):
        categories, items, comparisons, observations = check_items(basis, card, model_reason)
        if card.id == basis.card.id:
            # 没有设计来源也可以直接审阅已编译输入的真实诊断。
            label = '生成输入检查'
            categories.insert(0, CanvasCheckCategory(id='input', label=label, enabled=True, availability='ready'))
            items.insert(0, CanvasCheckItem(
                id='input', category='input', label=label, enabled=True, field_id='input',
                source={'canvas_id': document.id, 'card_id': card.id, 'port_id': 'check_basis', 'position': 0},
                requirement='核对本次编译的生成输入与可用配置', input_stamp=basis.basis_hash,
            ))
        standards, checks = requirement_items(document, basis.card, card, public, model_reason)
        if standards:
            categories.append(describe_category(card, 'requirements', standards, '没有适用的验收要求'))
            items.extend(standards)
            observations.update(checks)
        references = reference_checks(basis)
        model_ready = supports_check_image(check_model)
        owned = await owned_check_files(self.db, self.project_id,
            {ref.media.file_id for ref in references if ref.media.modality == 'image' and ref.media.file_id} if model_ready else set(),
            lock=lock_files)
        for ref in references:
            file = owned.get(ref.media.file_id)
            if ref.media.modality != 'image':
                reason = '当前参考素材检查未接入此媒体模态'
            elif not ref.media.available or not ref.media.basis_current or not ref.media.file_id:
                reason = '实际采用的参考素材不可用'
            elif not ref.purposes:
                reason = '实际提交中没有可核对的素材用途'
            elif not model_ready:
                reason = model_reason or '所选检查模型未接入图片读取能力'
            else:
                reason = None if file and file.type == 'image' else '实际采用的参考素材不可用'
            items.append(ref.item(card, reason))
            if reason is None:
                observations[ref.item_id] = ref.observation()
        categories.append(describe_category(card, REFERENCE_CATEGORY, items, '未采用具备明确关联要求的参考素材'))
        for item in items:
            item.estimated_calls = int(item.id in observations and item.availability == 'ready')
        return categories, items, comparisons, observations

    async def preview(self, canvas_id: str, card_id: str, check_model_id: str | None = None,
                      target_card_id: str | None = None) -> CanvasCheckPreview:
        """读取保存后的当前目标和适用项，不启动模型或写报告。"""
        canvas = await self.store.get(canvas_id)
        card, basis, document = await self._basis(canvas, card_id, target_card_id)
        if basis is None:
            if any(edge.target_card == card_id and edge.target_port == 'check_basis' for edge in document.edges):
                return CanvasCheckPreview(reason='请选择本次检查的生成目标')
            return CanvasCheckPreview(reason='请连接模型生成卡的生成检查依据')
        check_model, reason = await self.check_model(card, check_model_id)
        public = public_check_basis(basis)
        categories, items, _, _ = await self._items(document, basis, public, card, check_model, reason)
        bind_check_plan(public, card, check_model, items)
        return CanvasCheckPreview(basis=public, categories=categories, items=items,
                                  check_model_id=card.check_model_id,
                                  estimated_calls=estimate_calls(item for item in items if item.enabled))

    async def run(self, canvas_id: str, card_id: str, request: CanvasCheckRequest, *, focus=None,
                  report_id=None) -> CanvasCheckReportRead:
        """比较版本后执行本轮所选范围；不同检查拥有不同报告身份。"""
        canvas = await self.store.get(canvas_id, lock=True)
        target = {'card_id': card_id, 'canvas_id': canvas_id}
        if canvas.revision != request.expected_revision:
            raise diagnostic('CHECK_BASIS_CHANGED', '画布修订已变，请刷新检查依据', target, status=409, blocks=['check'])
        card, basis, document = await self._basis(canvas, card_id, request.target_card_id, lock_config=True)
        if basis is None:
            raise diagnostic('CHECK_TARGET_REQUIRED', '请连接并选择本次检查的生成目标', target, blocks=['check'])
        public = public_check_basis(basis)
        check_model, reason = await self.check_model(card, request.check_model_id)
        if focus:
            items, observations = requirement_items(document, basis.card, card, public, reason, focus=focus)
            comparisons = {}
        else:
            _, items, comparisons, observations = await self._items(document, basis, public, card, check_model, reason, lock_files=True)
            bind_check_plan(public, card, check_model, items)
        if public.basis_hash != request.basis_hash:
            raise diagnostic('CHECK_BASIS_CHANGED', '检查依据已变，请刷新后再检查', target, status=409, blocks=['check'])
        selected, omitted = select_check_items(items, request.item_id)
        if request.expected_calls is not None and request.expected_calls != estimate_calls(selected):
            raise diagnostic('CHECK_ESTIMATE_CHANGED', '预计调用次数已变化，请重新确认', target, status=409, blocks=['check'])
        if not selected:
            unavailable = next((item.reason for item in items if item.id == request.item_id), None)
            raise diagnostic('CHECK_ITEM_UNAVAILABLE', unavailable or '本轮没有所选的可执行检查项', target, blocks=['check'])

        report = CanvasCheckReportRead(id=report_id or uuid4().hex, check_card_id=card_id, created_at=datetime.now(UTC),
                                       scope='item' if request.item_id is not None or focus else 'all',
                                       basis=public, items=selected, omitted=omitted,
                                       results=[comparisons[item.id].evaluate() for item in selected if item.id in comparisons],
                                       check_model_id=card.check_model_id, configuration=check_configuration(card),
                                       enabled_item_ids=[item.id for item in items if item.enabled])
        if any(item.category == 'input' for item in selected):
            issues = public.input.diagnostics
            report.results.insert(0, CanvasCheckResult(
                item_id='input', outcome='risk' if issues else 'conforming',
                message='；'.join(issue.message for issue in issues) or '本次编译未发现输入问题',
                boundary='仅核对已保存输入的编译诊断，不预测生成效果，不替代运行预检。',
            ))
        tasks = {}
        if check_model is not None:
            for item in selected:
                if item.id not in observations or item.id in tasks:
                    continue
                observation = observations[item.id]
                group = [item]
                if item.category == 'requirements':
                    group = [entry for entry in selected if entry.category == 'requirements']
                    observation = {**observation, 'requirements': [observations[entry.id]['requirements'][0] for entry in group]}
                inputs = [('check_reference', 0, observation['file_id'])] if item.category == REFERENCE_CATEGORY else ()
                task = await TaskService(self.db).submit(
                    kind='canvas_check', project_id=self.project_id, target_type=CHECK_REPORT_TARGET, target_id=report.id,
                    title=f'{item.label} · {item.source.card_id}/{item.field_id}', provider_id=check_model.provider_id,
                    expected_target_version=canvas.revision, snapshot={
                        'item_id': item.id, 'execution_config': check_model.model_dump(mode='json'),
                        'observation': observation, 'check_category': item.category,
                    }, inputs=inputs)
                for entry in group:
                    tasks[entry.id] = task.id
            report.executions = [CanvasCheckExecution(item_id=key, status='queued') for key in tasks]
        return await persist_check_report(self.db, canvas_id, report, tasks)

    async def reports(self, canvas_id: str, card_id: str) -> list[CanvasCheckReportRead]:
        """按固定生成目标读取报告，验收卡入口还可回看本卡断线前的历史。"""
        canvas = await self.store.get(canvas_id)
        target = CanvasCheckReport.report['basis']['target_card_id'].as_string()
        if canvas.card_types.get(card_id, '').startswith('model.'):
            match = (target == card_id) | CanvasCheckReport.report['_joint_targets'][card_id].as_boolean().is_(True)
        elif canvas.card_types.get(card_id) == 'review.check':
            match = CanvasCheckReport.check_card_id == card_id
            for edge in canvas.document.get('edges', []):
                if edge['target_card'] == card_id and edge['target_port'] == 'check_basis':
                    observer = edge['source_card']
                    match |= (target == observer) | CanvasCheckReport.report['_joint_targets'][observer].as_boolean().is_(True)
        else:
            raise diagnostic('CHECK_CARD_NOT_FOUND', '验收卡不存在', {'card_id': card_id}, status=404, blocks=[])
        rows = await self.db.scalars(select(CanvasCheckReport).where(
            CanvasCheckReport.canvas_id == canvas_id, match
        ).order_by(CanvasCheckReport.created_at.desc(), CanvasCheckReport.id.desc()))
        return await self.read_reports(list(rows))

    async def archived_reports(self, canvas_id: str) -> list[CanvasCheckReportRead]:
        """List reports whose original check card is absent from the saved canvas."""
        canvas = await self.store.get(canvas_id)
        document = CanvasDocument.model_validate(canvas.document)
        live = [card.id for card in document.cards if isinstance(card, (CheckCard, ModelCard))]
        rows = await self.db.scalars(select(CanvasCheckReport).where(
            CanvasCheckReport.canvas_id == canvas_id, CanvasCheckReport.check_card_id.not_in(live),
        ).order_by(CanvasCheckReport.created_at.desc(), CanvasCheckReport.id.desc()))
        return await self.read_reports(list(rows))

    async def cancel(self, canvas_id: str, card_id: str, report_id: str) -> CanvasCheckReportRead:
        """Cancel unfinished tasks belonging to the original report only."""
        await self.store.get(canvas_id)
        row = await self.report_row(canvas_id, card_id, report_id)
        await self._cancel_tasks([row], '用户取消检查')
        return (await self.read_reports([row]))[0]

    async def followup_report(self, canvas_id, report_id):
        """按已授权的画布取原报告，当前入口另按所选问题核对。"""
        row = await self.db.scalar(select(CanvasCheckReport).where(
            CanvasCheckReport.canvas_id == canvas_id, CanvasCheckReport.id == report_id).with_for_update())
        if not row:
            raise diagnostic('CHECK_REPORT_NOT_FOUND', '检查报告不存在', {'report_id': report_id}, status=404, blocks=[])
        return row

    @staticmethod
    def followup_context(canvas, card_id, original, item):
        """原依据复核和返工复验都要求当前验收卡直接连接问题涉及的全部目标。"""
        context = CanvasOutputContext(CanvasDocument.model_validate(canvas.document))
        card = context.cards.get(card_id)
        if not isinstance(card, CheckCard):
            raise diagnostic('CHECK_CARD_NOT_FOUND', '请从连接原目标的验收卡发起', {'card_id': card_id}, status=404, blocks=['check'])
        _, targets = check_targets(context, card_id)
        required = {entry.source.card_id for entry in original.materials}
        if original.joint_products:
            index = original.items.index(item)
            required.update(entry.source.card_id for entry in original.joint_products[index:index + 2])
        if not (required or {original.basis.target_card_id}).issubset(targets):
            raise diagnostic('INVALID_CHECK_TARGET', '当前验收卡未连接全部原目标，请核对连线',
                             {'card_id': card_id, 'report_id': original.id}, status=409, blocks=['check'])
        return context

    async def report_row(self, canvas_id: str, card_id: str, report_id: str) -> CanvasCheckReport:
        """原入口或报告固定的生成目标可以操作报告，不跟随验收卡的新连线。"""
        target = CanvasCheckReport.report['basis']['target_card_id'].as_string()
        row = await self.db.scalar(select(CanvasCheckReport).where(
            CanvasCheckReport.canvas_id == canvas_id, CanvasCheckReport.id == report_id,
            (CanvasCheckReport.check_card_id == card_id) | (target == card_id),
        ))
        if row is None:
            raise diagnostic('CHECK_REPORT_NOT_FOUND', '检查报告不存在', {'card_id': card_id}, status=404, blocks=[])
        return row

    async def _cancel_tasks(self, reports: list[CanvasCheckReport], reason: str) -> None:
        """Request task cancellation in stable order, without acquiring generation locks."""
        targets = {task_id: row.id for row in reports for task_id in row.report.get('_tasks', {}).values()}
        if not targets:
            return
        tasks = await self.db.execute(select(Task.id, Task.target_id).where(
            Task.id.in_(targets), Task.project_id == self.project_id, Task.kind == 'canvas_check',
            Task.target_type == CHECK_REPORT_TARGET, Task.status.not_in(TERMINAL_TASK_STATUSES),
        ).order_by(Task.id))
        service = TaskService(self.db)
        for task_id, report_id in tasks:
            if targets[task_id] == report_id:
                await service.request_cancel(task_id, reason=reason)

    async def read_reports(self, rows: list[CanvasCheckReport]) -> list[CanvasCheckReportRead]:
        """Project task facts without a canvas lock or copying task-private snapshots."""
        task_ids = {task_id for row in rows for task_id in row.report.get('_tasks', {}).values()}
        tasks = {}
        if task_ids:
            facts = await self.db.execute(select(Task.id, Task.target_id, Task.status, Task.result, Task.error_message,
                                                      Task.cancel_requested_at)
                .where(Task.id.in_(task_ids), Task.project_id == self.project_id, Task.kind == 'canvas_check',
                       Task.target_type == CHECK_REPORT_TARGET))
            tasks = {(fact.target_id, fact.id): fact for fact in facts}
        reports = []
        for row in rows:
            report = CanvasCheckReportRead.model_validate(row.report)
            report.recheck_item_ids = _rule_rechecks(report)
            for execution in report.executions:
                task_id = row.report.get('_tasks', {}).get(execution.item_id)
                fact = tasks.get((report.id, task_id))
                if fact is None:
                    execution.status, execution.reason = 'failed', '检查任务记录不可用'
                else:
                    execution.status, execution.reason = TaskStatus(fact.status).value, fact.error_message
                    execution.cancel_requested = fact.cancel_requested_at is not None
                    if fact.status == TaskStatus.succeeded:
                        results = fact.result.get('results')
                        result = results.get(execution.item_id) if isinstance(results, dict) else fact.result
                        if result:
                            report.results.append(CanvasCheckResult.model_validate(result))
                            report.recheck_item_ids.append(execution.item_id)
                        else:
                            execution.status, execution.reason = 'failed', '检查模型未返回可解析的本项结论'
            retired = row.report.get('_retired_items', ())
            if retired:
                report.recheck_item_ids = [key for key in report.recheck_item_ids if key not in retired]
                for item in report.items:
                    if item.id in retired:
                        item.availability, item.reason = 'unavailable', '原设计卡已退役，仅可查看历史结论。'
            reports.append(report)
        return reports

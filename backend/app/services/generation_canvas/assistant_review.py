"""Follow the run receipts from an explicit assistant review request."""

from asyncio import CancelledError
from datetime import timedelta
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import and_, or_, select, tuple_, update

from app.core.identity import IdentityUnavailable, InvalidMembership, MissingIdentity, UnknownUser
from app.core.permissions import PermissionUnavailable
from app.services.generation_canvas.approval_access import authorized_canvas, recover_approval
from app.services.task_claim import scheduler_session
from app.models.canvas_assistant import CanvasAssistantGeneration
from app.models.generation_canvas import GenerationCanvas
from app.schemas.canvas_assistant_generation import CanvasAssistantReviewResult
from app.services.generation_canvas.assistant_generation import read_generation
from app.services.generation_canvas.assistant_checks import describe_entry
from app.services.generation_canvas.checks import CanvasChecks
from app.services.generation_canvas.runs import canvas_check_runs
from app.services.generation_canvas.errors import CanvasDomainError
from app.schemas.generation_canvas import CanvasDocument
from app.services.task_service import utcnow

_REVIEW_LEASE = timedelta(minutes=3)
_TERMINAL_VERSION_STATES = frozenset({'succeeded', 'failed', 'cancelled'})


def _available(now):
    return or_(CanvasAssistantGeneration.review_state == 'waiting', and_(
        CanvasAssistantGeneration.review_state == 'reviewing',
        CanvasAssistantGeneration.review_lease_until <= now,
    ))


async def _choose_review(sessions, identities, policy):
    """跨租户扫描只取调度标识，在原租户重新核实发起人后才能读生成回执。"""
    now = utcnow()
    generation_key = (CanvasAssistantGeneration.created_at, CanvasAssistantGeneration.canvas_id,
                      CanvasAssistantGeneration.source_id)
    query = select(
        *generation_key, GenerationCanvas.tenant_id, CanvasAssistantGeneration.initiator_user_id,
        GenerationCanvas.project_id,
    ).join(GenerationCanvas, GenerationCanvas.id == CanvasAssistantGeneration.canvas_id).where(
        _available(now), GenerationCanvas.tenant_id.is_not(None),
        CanvasAssistantGeneration.state.in_(('submitted', 'failed', 'rejected'))
    ).order_by(*generation_key).limit(16)
    page = query
    while True:
        async with sessions() as db:
            candidates = (await db.execute(page)).all()
        if not candidates:
            return None
        for _, canvas_id, source_id, tenant_id, user_id, project_id in candidates:
            try:
                access = await recover_approval(sessions, tenant_id, user_id, identities, policy)
                scoped = access.session() if access else scheduler_session(sessions.kw['bind'], tenant_id)
                async with scoped as db, db.begin():
                    allowed = access and await authorized_canvas(db, project_id, canvas_id, 'execute')
                    entry = await db.scalar(select(CanvasAssistantGeneration).where(
                        CanvasAssistantGeneration.canvas_id == canvas_id,
                        CanvasAssistantGeneration.source_id == source_id, _available(now),
                    ).with_for_update())
                    if not entry or entry.initiator_user_id != user_id:
                        continue
                    if not allowed or not entry.review_request:
                        entry.review_state, entry.review_token, entry.review_lease_until = 'stopped', None, None
                        continue
                    generation = await read_generation(db, canvas_id, source_id)
                    if any(version.state not in _TERMINAL_VERSION_STATES for version in generation.versions):
                        continue
                    token = uuid4().hex
                    entry.review_state, entry.review_token = 'reviewing', token
                    entry.review_lease_until = utcnow() + _REVIEW_LEASE
                    return access, canvas_id, source_id, project_id, token, generation.versions, entry.review_results or []
            except (IdentityUnavailable, PermissionUnavailable):
                continue
        page = query.where(tuple_(*generation_key) > tuple_(*candidates[-1][:3]))


async def _acceptance_plan(db, project_id, entry, result):
    """只列出该次运行的实际产物计划，后续对话确认前不接触验收执行器。"""
    checks = CanvasChecks(db, project_id)
    canvas = await checks.store.get(entry.canvas_id)
    document = CanvasDocument.model_validate(canvas.document)
    runs = canvas_check_runs(db, project_id)
    targets = {edge.target_card for edge in document.edges
               if edge.source_card == entry.card_id and edge.target_port == 'check_basis'}
    plans = []
    current = False
    for card in document.cards:
        if card.id not in targets or card.type != 'review.check':
            continue
        rows = await runs.preview_batch(canvas.id, card.id, 'post', None)
        products = [row for row in rows if row.product and row.product.run_id == result.run_id
                    and row.target_card_id == entry.card_id]
        if not products:
            continue
        current = True
        model, reason = await checks.check_model(card)
        for row in rows:
            product = row.product and row.product.run_id == result.run_id and row.target_card_id == entry.card_id
            included = any(material.source == candidate.product.source
                           and material.result_set_id == candidate.product.result_set_id
                           and (material.result_set_id or (material.file_id, material.text) == (candidate.product.file_id, candidate.product.text))
                           for material in row.materials for candidate in products)
            if product or included:
                if row.reason or reason:
                    plans.append(f'验收卡 {card.id} · {row.reason or reason}')
                else:
                    plans.append(f'验收卡 {card.id} · {describe_entry(row)} · 验收模型 {model.model_name}，预计调用 {row.estimated_calls} 次。')
    if targets and not current:
        return f'运行 {result.run_id} 的产物已替换或不再可用，请重新核对当前材料。'
    if plans:
        return '验收计划：' + '；'.join(plans) + '请在对话中指定验收卡及结果，确认后才会提交验收。'
    return f'运行 {result.run_id} 暂无可执行的产物验收计划，请先为 {entry.card_id} 准备验收卡和要求。'


async def _review_version(db, entry, item, project_id) -> CanvasAssistantReviewResult:
    result = CanvasAssistantReviewResult(run_id=item.run_id, version=item.version, reply='')
    if item.state != 'succeeded':
        result.reply = '生成已取消，本次没有可审看的成片。' if item.state == 'cancelled' else '生成未完成，本次没有可审看的成片。'
        return result
    try:
        result.reply = await _acceptance_plan(db, project_id, entry, result)
    except CanvasDomainError as error:
        if error.status_code in (403, 404):
            raise
        result.reply = error.detail['message']
    return result


async def _update_claim(sessions, canvas_id, source_id, token, **values) -> bool:
    async with sessions.begin() as db:
        changed = await db.execute(update(CanvasAssistantGeneration).where(
            CanvasAssistantGeneration.canvas_id == canvas_id, CanvasAssistantGeneration.source_id == source_id,
            CanvasAssistantGeneration.review_state == 'reviewing', CanvasAssistantGeneration.review_token == token,
        ).values(**values))
        return bool(changed.rowcount)


async def advance_assistant_reviews(sessions, *, identities, policy) -> None:
    """审看只生成验收计划。逐版锁定画布和领取记录，保留已完成的反馈，不能自行受理模型请求。"""
    claimed = await _choose_review(sessions, identities, policy)
    if claimed is None:
        return
    access, canvas_id, source_id, project_id, token, versions, results = claimed
    scoped = access.sessions()
    reviewed = {result['run_id'] for result in results}
    state = 'completed'
    try:
        for item in versions:
            if item.run_id in reviewed:
                continue
            async with scoped.begin() as db:
                if not await authorized_canvas(db, project_id, canvas_id, 'execute'):
                    raise InvalidMembership
                entry = await db.get(CanvasAssistantGeneration, (canvas_id, source_id), with_for_update=True)
                if not entry or entry.review_token != token:
                    return
                await access.verify_member()
                result = await _review_version(db, entry, item, project_id)
                await access.verify_member()
                if not await authorized_canvas(db, project_id, canvas_id, 'execute'):
                    raise InvalidMembership
                if entry.review_lease_until <= utcnow():
                    return
                results = [*results, result.model_dump(mode='json')]
                entry.review_results = results
                entry.review_lease_until = utcnow() + _REVIEW_LEASE
    except (MissingIdentity, InvalidMembership, UnknownUser):
        state = 'stopped'
    except HTTPException as error:
        if error.status_code not in (403, 404):
            raise
        state = 'stopped'
    except (IdentityUnavailable, PermissionUnavailable):
        state = 'waiting'
    except CancelledError:
        await _update_claim(scoped, canvas_id, source_id, token, review_state='waiting',
                            review_token=None, review_lease_until=None)
        raise
    await _update_claim(scoped, canvas_id, source_id, token, review_state=state,
                        review_token=None, review_lease_until=None)

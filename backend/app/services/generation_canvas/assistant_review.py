"""Follow the run receipts from an explicit assistant review request."""

from asyncio import CancelledError
from datetime import timedelta
from uuid import uuid4

from sqlalchemy import and_, or_, select, tuple_, update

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


async def _choose_review(sessions):
    """Find a terminal generation, then claim it before preparing the plan."""
    now = utcnow()
    generation_key = (CanvasAssistantGeneration.created_at, CanvasAssistantGeneration.canvas_id,
                      CanvasAssistantGeneration.source_id)
    async with sessions() as db:
        query = select(
            CanvasAssistantGeneration.created_at,
            CanvasAssistantGeneration.canvas_id, CanvasAssistantGeneration.source_id,
            CanvasAssistantGeneration.review_results,
            GenerationCanvas.project_id,
        ).join(GenerationCanvas, GenerationCanvas.id == CanvasAssistantGeneration.canvas_id).where(
            _available(now), CanvasAssistantGeneration.state.in_(('submitted', 'failed', 'rejected'))
        ).order_by(*generation_key).limit(16)
        page = query
        while candidates := (await db.execute(page)).all():
            for _, canvas_id, source_id, results, project_id in candidates:
                generation = await read_generation(db, canvas_id, source_id)
                if generation is None or any(version.state not in _TERMINAL_VERSION_STATES
                                             for version in generation.versions):
                    continue
                token = uuid4().hex
                changed = await db.execute(update(CanvasAssistantGeneration).where(
                    CanvasAssistantGeneration.canvas_id == canvas_id, CanvasAssistantGeneration.source_id == source_id,
                    _available(now),
                ).values(review_state='reviewing', review_token=token, review_lease_until=now + _REVIEW_LEASE))
                if changed.rowcount:
                    await db.commit()
                    return canvas_id, source_id, project_id, token, generation.versions, results or []
            page = query.where(tuple_(*generation_key) > tuple_(*candidates[-1][:3]))
    return None


async def _acceptance_plan(db, project_id, entry, result):
    """只列出该次运行的实际产物计划，后续对话确认前不接触验收执行器。"""
    checks = CanvasChecks(db, project_id)
    canvas = await checks.store.get(entry.canvas_id)
    document = CanvasDocument.model_validate(canvas.document)
    runs = canvas_check_runs(db, project_id)
    targets = {edge.target_card for edge in document.edges
               if edge.source_card == entry.card_id and edge.target_port == 'check_basis'}
    plans = []
    for card in document.cards:
        if card.id not in targets or card.type != 'review.check':
            continue
        rows = await runs.preview_batch(canvas.id, card.id, 'post', None)
        products = [row for row in rows if row.product and row.product.run_id == result.run_id
                    and row.target_card_id == entry.card_id]
        older = [row.key for row in products if not row.current]
        if older and any(row.materials for row in rows):
            rows = await runs.preview_batch(canvas.id, card.id, 'post', None, version_keys=older)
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
    if plans:
        return '验收计划：' + '；'.join(plans) + '请在对话中指定验收卡及结果，确认后才会提交验收。'
    return f'运行 {result.run_id} 暂无可执行的产物验收计划，请先为 {entry.card_id} 准备验收卡和要求。'


async def _review_version(sessions, identity, item, project_id) -> CanvasAssistantReviewResult | None:
    canvas_id, source_id, token = identity
    result = CanvasAssistantReviewResult(run_id=item.run_id, version=item.version, reply='')
    if item.state != 'succeeded':
        result.reply = '生成已取消，本次没有可审看的成片。' if item.state == 'cancelled' else '生成未完成，本次没有可审看的成片。'
        return result
    async with sessions() as db:
        entry = await db.get(CanvasAssistantGeneration, (canvas_id, source_id))
        if entry is None or entry.review_token != token:
            return None
        try:
            result.reply = await _acceptance_plan(db, project_id, entry, result)
        except CanvasDomainError as error:
            result.reply = error.detail['message']
        return result


async def _update_claim(sessions, canvas_id, source_id, token, **values) -> bool:
    async with sessions.begin() as db:
        changed = await db.execute(update(CanvasAssistantGeneration).where(
            CanvasAssistantGeneration.canvas_id == canvas_id, CanvasAssistantGeneration.source_id == source_id,
            CanvasAssistantGeneration.review_state == 'reviewing', CanvasAssistantGeneration.review_token == token,
        ).values(**values))
        return bool(changed.rowcount)


async def advance_assistant_reviews(sessions) -> None:
    """Recover a follow-up and resume at its next version without redoing saved feedback."""
    claimed = await _choose_review(sessions)
    if claimed is None:
        return
    canvas_id, source_id, project_id, token, versions, results = claimed
    reviewed = {result['run_id'] for result in results}
    try:
        for item in versions:
            if item.run_id in reviewed:
                continue
            result = await _review_version(sessions, (canvas_id, source_id, token), item, project_id)
            if result is None:
                return
            results.append(result.model_dump(mode='json'))
            if not await _update_claim(sessions, canvas_id, source_id, token, review_results=results,
                                       review_lease_until=utcnow() + _REVIEW_LEASE):
                return
        await _update_claim(sessions, canvas_id, source_id, token, review_state='completed',
                            review_token=None, review_lease_until=None)
    except CancelledError:
        await _update_claim(sessions, canvas_id, source_id, token, review_state='waiting',
                            review_token=None, review_lease_until=None)
        raise

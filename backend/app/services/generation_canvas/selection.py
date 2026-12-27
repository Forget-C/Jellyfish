"""范围确认只编排本次指定的单卡受理，不调度后续依赖。"""
import logging

from fastapi import HTTPException
from app.core.tenant_access import TenantAccess, request_initiator
from app.models.generation_canvas import CanvasPreview, CanvasRunReceipt
from app.services.generation_canvas.execution_basis import digest
from app.services.generation_canvas.store import CanvasStore
from app.schemas.generation_canvas import CanvasRunSubmit, CanvasSelectionItem, CanvasSelectionResult
from app.services.generation_canvas.errors import CanvasDomainError, diagnostic
from app.services.generation_canvas.lifecycle import canvas_lifecycle
from app.services.generation_canvas.runtime import CanvasRuntime
from app.services.studio.project_access import require_project


async def submit_selection(access: TenantAccess, project_id: str, canvas_id: str,
                           items: list[CanvasSelectionItem]) -> list[CanvasSelectionResult]:
    """逐卡复核权限并独立提交。提交结果不明确时只允许查询原请求。"""
    if not items or any(len({getattr(item, field) for item in items}) != len(items)
                        for field in ('card_id', 'request_id', 'preview_token')):
        raise diagnostic('INVALID_SELECTION', '请选择不重复的生成卡和请求', {'canvas_id': canvas_id}, blocks=['run'])
    results = []
    for item in items:
        command = CanvasRunSubmit(request_id=item.request_id, preview_token=item.preview_token)
        try:
            async with access.session() as db:
                await canvas_lifecycle(db, project_id).ensure_access(canvas_id)
                if project_id:
                    await require_project(db, project_id, 'execute')
                runtime = CanvasRuntime(db, project_id)
                verified = await runtime.verify_submission(canvas_id, command)
                # 先锁画布，再用保存点隔离可能已创建的运行。明确拒绝与成功共用请求身份。
                await CanvasStore(db, project_id).get(canvas_id, lock=True)
                try:
                    async with db.begin_nested():
                        receipt = await runtime.submit(canvas_id, command, selection_card=item.card_id,
                                                       verified_media=verified)
                    result = CanvasSelectionResult(card_id=item.card_id, status='accepted', receipt=receipt)
                except CanvasDomainError as exc:
                    status = {'RUN_SCOPE_BUSY': 'busy', 'PREVIEW_STALE': 'stale'}.get(exc.detail['code'], 'blocked')
                    result = CanvasSelectionResult(card_id=item.card_id, status=status, message=exc.detail['message'])
                    preview = await db.get(CanvasPreview, command.preview_token)
                    if (preview and preview.canvas_id == canvas_id and preview.card_id == item.card_id
                            and not await db.get(CanvasRunReceipt, (canvas_id, command.request_id))):
                        exc.detail['target'] = {**exc.detail['target'], 'rejected_card': item.card_id}
                        db.add(CanvasRunReceipt(
                            canvas_id=canvas_id, request_id=command.request_id,
                            request_hash=digest(command.model_dump(exclude={'request_id'})),
                            response={'rejection': exc.detail, 'initiator': request_initiator(db)}))
                await db.commit()
        except HTTPException:
            result = CanvasSelectionResult(card_id=item.card_id, status='blocked', message='无法受理，请核实访问权限')
        except Exception:
            logging.getLogger(__name__).exception('画布运行回执待核实 request_id=%s', item.request_id)
            result = CanvasSelectionResult(card_id=item.card_id, status='unknown')
        results.append(result)
    return results

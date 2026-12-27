"""通用任务查询与取消接口；状态写入统一交由 TaskService。"""

from datetime import datetime

from fastapi import APIRouter, Depends, Header, HTTPException, Query
from fastapi.responses import StreamingResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts.task import TaskStatus
from app.api.tenant import get_tenant_db
from app.schemas.common import ApiResponse, success_response
from app.schemas.task import TaskCancelRead, TaskCancelRequest, TaskPageRead, TaskResultRead, TaskStatusRead, TaskOutputPageRead, ActorImageParametersRead, TaskEventRead
from app.services.event_access import guarded_events
from app.services.task_events import stream_task_events
from app.services.task_queries import TaskQueries, remote_cancellation_view, timestamp
from app.services.task_service import TaskService

router = APIRouter()


class TaskEventStream(StreamingResponse):
    """Serve an SSE body whose data frames carry individual task events."""

    media_type = "text/event-stream"


TASK_EVENT_RESPONSES = {200: {"content": {"text/event-stream": {"itemSchema": {
    "type": "object", "required": ["data"], "properties": {
        "data": {"type": "string", "contentMediaType": "application/json",
                 "contentSchema": {"$ref": "#/components/schemas/TaskEventRead"}}}}}}}}


@router.get("/tasks", response_model=ApiResponse[TaskPageRead], summary="任务历史与活动任务列表")
async def list_tasks(
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
    statuses: list[TaskStatus] | None = Query(None),
    task_kind: str | None = Query(None),
    target_type: str | None = Query(None),
    target_id: str | None = Query(None),
    project_id: str | None = Query(None),
    created_from: datetime | None = Query(None),
    created_before: datetime | None = Query(None),
    recent_seconds: int | None = Query(None, ge=0, le=86400),
    cursor: str | None = Query(None, max_length=512),
    limit: int = Query(50, ge=1, le=100),
) -> ApiResponse[TaskPageRead]:
    """按创建时间游标查询，不默认隐藏历史；日期范围为前闭后开。"""
    return success_response(await TaskQueries(db).list(
        statuses=statuses, task_kind=task_kind, target_type=target_type, target_id=target_id,
        project_id=project_id, created_from=created_from, created_before=created_before,
        recent_seconds=recent_seconds, cursor=cursor, limit=limit,
    ))


@router.get("/tasks/outputs", response_model=ApiResponse[TaskOutputPageRead], summary="查询业务目标的生成产物历史")
async def list_task_outputs(
    target_type: str = Query(...), target_id: str = Query(...),
    cursor: str | None = Query(None, max_length=512), limit: int = Query(100, ge=1, le=100),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[TaskOutputPageRead]:
    """业务面板按目标读取输出；实际采用操作仍由对应业务接口完成。"""
    return success_response(await TaskQueries(db).outputs(
        target_type=target_type, target_id=target_id, cursor=cursor, limit=limit,
    ))


@router.get("/tasks/asset-images/{entity_type}/{entity_id}/{image_id}/parameters", response_model=ApiResponse[ActorImageParametersRead | None], summary="读取资产图片已有生成参数")
async def get_asset_image_parameters(
    entity_type: str, entity_id: str, image_id: int, db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[ActorImageParametersRead | None]:
    """仅返回已有来源快照，类别与图片归属由服务校验。"""
    return success_response(await TaskQueries(db).asset_image_parameters(entity_type, entity_id, image_id))


@router.get("/tasks/{task_id}/status", response_model=ApiResponse[TaskStatusRead], summary="查询任务状态与进度")
async def get_task_status(task_id: str, db: AsyncSession = Depends(get_tenant_db, scope="function")) -> ApiResponse[TaskStatusRead]:
    """直接返回主表轻量状态。"""
    return success_response(await TaskQueries(db).status(task_id))


@router.get("/tasks/{task_id}/events", response_model=TaskEventRead, operation_id="task_events",
            response_class=TaskEventStream, responses=TASK_EVENT_RESPONSES, summary="订阅任务进度与结果事件")
async def task_events(
    task_id: str, cursor: int | None = Query(None, ge=0, le=2147483647),
    last_event_id: int | None = Header(None, ge=0, le=2147483647),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
):
    """按事件序号续读，连接期间每次查询使用独立短事务。"""
    _, head = await TaskQueries(db).event_head(task_id)
    after = cursor if cursor is not None else last_event_id
    if after is not None and after > head:
        raise HTTPException(status_code=422, detail="invalid_task_event_cursor")
    return TaskEventStream(guarded_events(stream_task_events(db.access, task_id, after)),
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


@router.get("/tasks/{task_id}/result", response_model=ApiResponse[TaskResultRead], summary="查询任务结果")
async def get_task_result(task_id: str, db: AsyncSession = Depends(get_tenant_db, scope="function")) -> ApiResponse[TaskResultRead]:
    """业务面板按需读取任务结果和已保存的部分产物。"""
    return success_response(await TaskQueries(db).result(task_id))


@router.post("/tasks/{task_id}/cancel", response_model=ApiResponse[TaskCancelRead], summary="请求取消任务")
async def cancel_task(
    task_id: str, body: TaskCancelRequest, db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[TaskCancelRead]:
    """原发起人具备当前任务取消资格时，排队任务立即取消，运行任务登记取消意图。"""
    task = await TaskService(db).request_cancel(task_id, reason=body.reason, queued_only=body.queued_only)
    if task is None:
        raise HTTPException(status_code=404, detail="Task not found")
    return success_response(TaskCancelRead(
        task_id=task.id, status=task.status, cancel_requested=task.cancel_requested_at is not None,
        remote_cancellation=remote_cancellation_view(task),
        cancel_requested_at_ts=timestamp(task.cancel_requested_at),
        effective_immediately=task.status == TaskStatus.cancelled,
    ))

"""实验室会话与用户可见消息历史接口。"""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.tenant import get_tenant_db
from app.services.studio.experiment_access import create_experiment, list_experiments, require_experiment
from app.models.experiment_sessions import ExperimentMessage, ExperimentSession
from app.schemas.common import ApiResponse, created_response, empty_response, success_response
from app.schemas.interaction import ConversationGenerationHeader
from app.schemas.studio.experiment_sessions import (
    ExperimentSessionCreate,
    ExperimentSessionRead,
    ExperimentSessionUpdate,
    LabType,
)
from app.services.chat.laboratory import clear_legacy_history, pending_dispatches
from app.services.studio.experiment_messages import has_active_experiment_tasks

router = APIRouter()

# TODO(P2-audit): 会话删除和清空历史需要记录操作者、目标会话、原因与时间。


async def _serialize_experiment_session(session: ExperimentSession, db: AsyncSession) -> ExperimentSessionRead:
    """补充会话列表所需的最近消息摘要与运行中任务标识。"""
    latest_message = await db.scalar(
        select(ExperimentMessage)
        .where(ExperimentMessage.session_id == session.id)
        .order_by(ExperimentMessage.sequence.desc())
        .limit(1)
    )
    has_running_task = await has_active_experiment_tasks(db, session.id)
    preview = latest_message.content.strip()[:80] if latest_message and latest_message.content else None
    return ExperimentSessionRead.model_validate(session).model_copy(
        update={
            "last_message_preview": preview,
            "has_running_task": has_running_task,
        }
    )


@router.post("", response_model=ApiResponse[ExperimentSessionRead], status_code=status.HTTP_201_CREATED)
async def create_experiment_session(body: ExperimentSessionCreate, db: AsyncSession = Depends(get_tenant_db, scope='function')) -> ApiResponse[ExperimentSessionRead]:
    """创建仅用于展示历史的新实验会话。"""
    session = await create_experiment(db, body)
    return created_response(ExperimentSessionRead.model_validate(session))


@router.get("", response_model=ApiResponse[list[ExperimentSessionRead]])
async def list_experiment_sessions(lab_type: LabType = Query(...), db: AsyncSession = Depends(get_tenant_db, scope='function')) -> ApiResponse[list[ExperimentSessionRead]]:
    """按实验室类型读取最近更新的会话列表。"""
    rows = await list_experiments(db, lab_type)
    return success_response([await _serialize_experiment_session(row, db) for row in rows])


@router.patch("/{session_id}", response_model=ApiResponse[ExperimentSessionRead])
async def update_experiment_session(session_id: str, body: ExperimentSessionUpdate, db: AsyncSession = Depends(get_tenant_db, scope='function')) -> ApiResponse[ExperimentSessionRead]:
    """更新会话标题。"""
    session = await require_experiment(db, session_id, lock=True)
    session.title = body.title.strip()
    await db.commit()
    await db.refresh(session)
    return success_response(ExperimentSessionRead.model_validate(session))


@router.delete("/{session_id}", response_model=ApiResponse[None],
               responses={409: {"description": "会话仍有未结束的轮次、任务或压缩请求"}})
async def delete_experiment_session(session_id: str, db: AsyncSession = Depends(get_tenant_db, scope='function')) -> ApiResponse[None]:
    """锁定会话并检查活动任务，避免与新任务提交交错。

    P2 接入审计后，应在提交成功的同一事务中记录删除事件。
    """
    session = await require_experiment(db, session_id, lock=True)
    has_task = await has_active_experiment_tasks(db, session_id)
    if session.active_turn or has_task:
        raise HTTPException(status_code=409, detail="Session with generation tasks cannot be deleted")
    pending = await pending_dispatches(db, session)
    if any('reply_input' in state for state in pending.values()):
        raise HTTPException(409, 'LAB_DISPATCH_UNKNOWN')
    if pending:
        raise HTTPException(409, 'CHAT_COMPACTION_BUSY')
    await db.delete(session)
    await db.commit()
    return empty_response()


@router.delete("/{session_id}/messages", response_model=ApiResponse[None],
               responses={409: {"description": "会话已变化或仍有未结束的轮次或任务"}})
async def clear_experiment_messages(session_id: str, db: AsyncSession = Depends(get_tenant_db, scope='function'),
                                    conversation_generation: ConversationGenerationHeader = 0) -> ApiResponse[None]:
    """清空不含生成任务的会话历史，避免运行任务失去展示归属。

    多模态聊天通过 X-Conversation-Generation 校验会话代次，试模入口沿用原行为。
    """
    await require_experiment(db, session_id)
    await clear_legacy_history(db, session_id, conversation_generation=conversation_generation)
    await db.commit()
    return empty_response()

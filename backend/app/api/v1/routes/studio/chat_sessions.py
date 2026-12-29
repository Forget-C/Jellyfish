"""Public session operations for the canvas chat profile."""

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.routes.studio.generation_canvases import canvas_db
from app.schemas.canvas_assistant import CanvasAssistantHistory, CanvasAssistantMessage, CanvasAssistantQueueItem
from app.services.generation_canvas.assistant import CanvasAssistant
from app.schemas.canvas_assistant_edit import CanvasAssistantProposalDecision, CanvasAssistantProposalResult
from app.schemas.canvas_assistant_generation import CanvasAssistantGenerationApproval, CanvasAssistantGenerationRead
from app.schemas.canvas_assistant_layout import CanvasAssistantLayout, CanvasAssistantLayoutDecision
from app.schemas.common import ApiResponse, success_response
from app.schemas.interaction import ConversationGenerationHeader
from app.services.chat.snapshots import stop_canvas_snapshot
from app.services.generation_canvas.assistant_confirmation_receipts import read_confirmation_receipt
from app.services.generation_canvas.assistant_generation import reapprove_generation
from app.services.generation_canvas.assistant_layout import decide_assistant_layout
from app.services.generation_canvas.assistant_versioned_approval import automatic_decisions
from app.services.generation_canvas.assistant_proposal_decisions import decide_canvas_assistant_proposal

router = APIRouter()


@router.post('/canvas/{canvas_id}/turns/{source_id}/stop/snapshot',
             response_model=ApiResponse[CanvasAssistantHistory], operation_id='chat_canvas_stop_snapshot')
async def canvas_stop_snapshot(canvas_id: str, source_id: str, project_id: str = '',
                               db: AsyncSession = Depends(canvas_db('execute'), scope='function'),
                               conversation_generation: ConversationGenerationHeader = 0):
    """Confirm the stop together with the new cursor and current assistant state."""
    return success_response(await stop_canvas_snapshot(db, canvas_id, project_id, source_id, conversation_generation))


@router.post('/canvas/{canvas_id}/confirmation-receipts/{source_id}', response_model=ApiResponse[list[str] | None],
             operation_id='chat_canvas_confirmation_receipt')
async def confirmation_receipt(canvas_id: str, source_id: str, body: CanvasAssistantProposalDecision,
                               db: AsyncSession = Depends(canvas_db('read'), scope='function'),
                               conversation_generation: ConversationGenerationHeader = 0):
    """只读核实原审批批次是否已提交，不批准、续跑或重放任何选择。"""
    return success_response(await read_confirmation_receipt(db, canvas_id, source_id, body, conversation_generation))


@router.post('/canvas/{canvas_id}/proposals/{source_id}', response_model=ApiResponse[CanvasAssistantProposalResult],
             operation_id='chat_canvas_decide')
async def decide_assistant_proposal(canvas_id: str, source_id: str, body: CanvasAssistantProposalDecision,
                                    project_id: str = '', db: AsyncSession = Depends(canvas_db('execute'), scope='function'),
                                    conversation_generation: ConversationGenerationHeader = 0):
    """Approve a saved preview through the existing canvas save transaction, or reject it."""
    return success_response(await decide_canvas_assistant_proposal(
        db, project_id, canvas_id, source_id, body, conversation_generation=conversation_generation))


@router.post('/canvas/{canvas_id}/layout/{source_id}', response_model=ApiResponse[CanvasAssistantLayout],
             operation_id='chat_canvas_layout')
async def decide_layout(canvas_id: str, source_id: str, body: CanvasAssistantLayoutDecision,
                        project_id: str = '', db: AsyncSession = Depends(canvas_db('update'), scope='function'),
                        conversation_generation: ConversationGenerationHeader = 0):
    """Approve a local layout or record the editing browser's result."""
    layout, claimed = await decide_assistant_layout(
        db, project_id, canvas_id, source_id, body.action, conversation_generation=conversation_generation, review=automatic_decisions)
    return success_response(layout, meta={'claimed': claimed} if body.action == 'claim' else None)


@router.post('/canvas/{canvas_id}/generations/{source_id}/approval',
             response_model=ApiResponse[CanvasAssistantGenerationRead], operation_id='chat_canvas_generation')
async def reapprove_canvas_generation(canvas_id: str, source_id: str, body: CanvasAssistantGenerationApproval,
                                     project_id: str = '', db: AsyncSession = Depends(canvas_db('execute'), scope='function'),
                                     conversation_generation: ConversationGenerationHeader = 0):
    """Accept the exact changed generation input without resubmitting earlier versions."""
    return success_response(await reapprove_generation(
        db, project_id, canvas_id, source_id, body, conversation_generation=conversation_generation))


@router.post('/canvas/{canvas_id}/queue', response_model=ApiResponse[CanvasAssistantQueueItem],
             operation_id='chat_canvas_enqueue')
async def enqueue_canvas_message(canvas_id: str, body: CanvasAssistantMessage, project_id: str = '',
                                 db: AsyncSession = Depends(canvas_db('execute'), scope='function'),
                                 conversation_generation: ConversationGenerationHeader = 0):
    """明确指定下一轮处理，普通发送和续答仍使用原入口。"""
    assistant = CanvasAssistant(db, project_id)
    return success_response(await assistant.enqueue(canvas_id, body, conversation_generation))


@router.delete('/canvas/{canvas_id}/queue/{request_id}', response_model=ApiResponse[CanvasAssistantQueueItem],
               operation_id='chat_canvas_remove_queued')
async def remove_canvas_message(canvas_id: str, request_id: str, project_id: str = '',
                                db: AsyncSession = Depends(canvas_db('execute'), scope='function'),
                                conversation_generation: ConversationGenerationHeader = 0):
    """仅原发起人可在受理为轮次前撤回。"""
    assistant = CanvasAssistant(db, project_id)
    return success_response(await assistant.remove_queued(canvas_id, request_id, conversation_generation))

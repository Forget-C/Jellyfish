"""Public session operations for the canvas chat profile."""

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.dependencies import get_db
from app.schemas.canvas_assistant import CanvasAssistantHistory
from app.schemas.canvas_assistant_edit import CanvasAssistantProposalDecision, CanvasAssistantProposalResult
from app.schemas.canvas_assistant_generation import CanvasAssistantGenerationApproval, CanvasAssistantGenerationRead
from app.schemas.canvas_assistant_layout import CanvasAssistantLayout, CanvasAssistantLayoutDecision
from app.schemas.common import ApiResponse, success_response
from app.schemas.interaction import ConversationGenerationHeader
from app.services.chat.snapshots import stop_canvas_snapshot
from app.services.generation_canvas.assistant import CanvasAssistant
from app.services.generation_canvas.assistant_generation import reapprove_generation
from app.services.generation_canvas.assistant_layout import decide_assistant_layout
from app.services.generation_canvas.assistant_proposal_decisions import decide_canvas_assistant_proposal

router = APIRouter()


@router.post('/canvas/{canvas_id}/turns/{source_id}/stop/snapshot',
             response_model=ApiResponse[CanvasAssistantHistory], operation_id='chat_canvas_stop_snapshot')
async def canvas_stop_snapshot(canvas_id: str, source_id: str, project_id: str = '',
                               db: AsyncSession = Depends(get_db, scope='function'),
                               conversation_generation: ConversationGenerationHeader = 0):
    """Confirm the stop together with the new cursor and current assistant state."""
    return success_response(await stop_canvas_snapshot(db, canvas_id, project_id, source_id, conversation_generation))


@router.post('/canvas/{canvas_id}/proposals/{source_id}', response_model=ApiResponse[CanvasAssistantProposalResult],
             operation_id='chat_canvas_decide')
async def decide_assistant_proposal(canvas_id: str, source_id: str, body: CanvasAssistantProposalDecision,
                                    project_id: str = '', db: AsyncSession = Depends(get_db, scope='function'),
                                    conversation_generation: ConversationGenerationHeader = 0):
    """Approve a saved preview through the existing canvas save transaction, or reject it."""
    await CanvasAssistant(db, project_id).require_conversation(canvas_id, conversation_generation)
    return success_response(await decide_canvas_assistant_proposal(db, project_id, canvas_id, source_id, body))


@router.post('/canvas/{canvas_id}/layout/{source_id}', response_model=ApiResponse[CanvasAssistantLayout],
             operation_id='chat_canvas_layout')
async def decide_layout(canvas_id: str, source_id: str, body: CanvasAssistantLayoutDecision,
                        project_id: str = '', db: AsyncSession = Depends(get_db),
                        conversation_generation: ConversationGenerationHeader = 0):
    """Approve a local layout or record the editing browser's result."""
    await CanvasAssistant(db, project_id).require_conversation(canvas_id, conversation_generation)
    return success_response(await decide_assistant_layout(db, project_id, canvas_id, source_id, body.action))


@router.post('/canvas/{canvas_id}/generations/{source_id}/approval',
             response_model=ApiResponse[CanvasAssistantGenerationRead], operation_id='chat_canvas_generation')
async def reapprove_canvas_generation(canvas_id: str, source_id: str, body: CanvasAssistantGenerationApproval,
                                     project_id: str = '', db: AsyncSession = Depends(get_db, scope='function'),
                                     conversation_generation: ConversationGenerationHeader = 0):
    """Accept the exact changed generation input without resubmitting earlier versions."""
    await CanvasAssistant(db, project_id).require_conversation(canvas_id, conversation_generation)
    return success_response(await reapprove_generation(db, project_id, canvas_id, source_id, body))

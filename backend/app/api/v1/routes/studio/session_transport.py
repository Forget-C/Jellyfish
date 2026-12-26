"""Send a turn or follow a session without client-side routing information."""
from typing import Annotated

from fastapi import APIRouter, Depends, Header, HTTPException, Path, Query
from fastapi.responses import JSONResponse, Response, StreamingResponse
from fastapi.exceptions import RequestValidationError
from pydantic import SkipValidation, ValidationError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts.generation import GenerationSubmitRequest
from app.api.tenant import get_tenant_db
from app.services.studio.experiment_access import require_experiment
from app.services.generation_canvas.store import CanvasStore
from app.services.studio.project_access import require_project
from app.models.generation_canvas import GenerationCanvas
from app.schemas.chat import ChatEvent, ChatSessionKind, ChatSessionSnapshot, ChatTurnReceipt
from app.schemas.canvas_assistant import CanvasAssistantMessage, CanvasAssistantQuestionAnswer
from app.schemas.common import ApiResponse, error_response, success_response
from app.schemas.interaction import ConversationGenerationHeader, InteractionRequestHeader
from app.core.contracts.directing.storyboard_interaction import StoryboardAnswer
from app.schemas.studio.lab_chat import ArtifactAnswer, LabChatCommand
from app.schemas.studio.text_lab import TextLabRunRequest
from app.services.chat import commands
from app.services.event_access import event_reader
from app.services.task_queries import TaskQueries
from app.services.chat.snapshots import session_snapshot
from app.services.chat.stream import session_event_stream
from app.services.directing.storyboard_dialogue import storyboard_event_page, storyboard_session
from app.services.generation_canvas.assistant import CanvasAssistant
from app.services.studio.media_trials import media_event_page
from app.services.studio.session_events import session_event_page

router = APIRouter()
Database = Annotated[AsyncSession, Depends(get_tenant_db, scope='function')]
Answer = SkipValidation[CanvasAssistantQuestionAnswer | ArtifactAnswer | StoryboardAnswer]
Command = SkipValidation[CanvasAssistantMessage | LabChatCommand | TextLabRunRequest | GenerationSubmitRequest]


class SessionEventStream(StreamingResponse):
    media_type = 'text/event-stream'


async def typed_session_owner(db, kind, session_id, action='read'):
    """按会话类型定位真实目标，画布助手继承原项目与私人画布访问范围。"""
    if kind == 'canvas':
        canvas = await db.get(GenerationCanvas, session_id)
        if not canvas or canvas.id != session_id:
            raise HTTPException(404, 'Chat session not found')
        await CanvasStore(db, canvas.project_id).get(session_id)
        if canvas.project_id:
            await require_project(db, canvas.project_id, action)
        return kind, canvas.project_id
    if kind == 'storyboard':
        if action == 'read':
            await TaskQueries(db).event_head(session_id)
        return kind, (await storyboard_session(db, session_id)).project_id
    await require_experiment(db, session_id, kind)
    return kind, None


def command_for(schema, data):
    try:
        return schema.model_validate(data)
    except ValidationError as exc:
        raise RequestValidationError(exc.errors()) from exc


EVENT_RESPONSES = {200: {'content': {'text/event-stream': {'itemSchema': {
    'type': 'object', 'required': ['data'], 'properties': {
        'data': {'type': 'string', 'contentMediaType': 'application/json',
                 'contentSchema': {'$ref': '#/components/schemas/ChatEvent'}}}}}}}}


@router.post('/{kind}/{session_id}/turns', operation_id='chat_bound_send',
             responses={403: {'description': '无权重放其他成员发起的轮次'}},
             response_model=ApiResponse[ChatTurnReceipt], status_code=202)
async def send_bound_turn(kind: ChatSessionKind, session_id: str, body: Command,
                          db: Database, idempotency_key: InteractionRequestHeader = None,
                          conversation_generation: ConversationGenerationHeader = 0):
    """Admit a turn in the session identified by the path."""
    owner = await typed_session_owner(db, kind, session_id, 'execute')
    kind, _ = owner
    if kind == 'storyboard':
        raise HTTPException(405, 'Storyboard sessions only accept answers to task questions')
    if kind == 'canvas' and isinstance(body, dict) and 'turns' in body:
        raise HTTPException(409, 'The draft has already been saved')
    if kind in ('text', 'image', 'video') and not idempotency_key:
        raise HTTPException(422, 'Idempotency-Key required')
    schemas = {'canvas': CanvasAssistantMessage, 'chat': LabChatCommand, 'text': TextLabRunRequest}
    command = command_for(schemas.get(kind, GenerationSubmitRequest), body)
    receipt = await commands.send(db, session_id, owner, command, idempotency_key, conversation_generation)
    return success_response(receipt, code=202)


@router.get('/{kind}/{session_id}/requests/{request_id}', operation_id='chat_bound_media_receipt',
            response_model=ApiResponse[ChatTurnReceipt])
async def bound_media_receipt(kind: ChatSessionKind, session_id: str, db: Database, response: Response,
                              request_id: Annotated[str, Path(min_length=1, max_length=64, pattern=r'^[a-zA-Z0-9_-]+$')]):
    """Look up an accepted media request without changing its task or event history."""
    await typed_session_owner(db, kind, session_id)
    if kind not in ('image', 'video'):
        raise HTTPException(404, 'Chat session does not support media receipts')
    receipt = await commands.media_request_receipt(db, session_id, request_id)
    if receipt is None:
        return JSONResponse(status_code=404, headers={'Cache-Control': 'no-store'},
                            content=error_response(code=404, message='Laboratory interaction request not found').model_dump())
    response.headers['Cache-Control'] = 'no-store'
    return success_response(receipt)


@router.post('/{kind}/{session_id}/turns/{turn_id}/answer', operation_id='chat_bound_answer',
             responses={403: {'description': '无权续答其他成员发起的轮次'}},
             response_model=ApiResponse[ChatTurnReceipt], status_code=202)
async def answer_bound_turn(kind: ChatSessionKind, session_id: str, turn_id: str, body: Answer,
                            db: Database,
                            conversation_generation: ConversationGenerationHeader = 0):
    """Admit an answer to a question in the bound session."""
    owner = await typed_session_owner(db, kind, session_id, 'execute')
    kind, _ = owner
    schema = {'canvas': CanvasAssistantQuestionAnswer, 'chat': ArtifactAnswer, 'storyboard': StoryboardAnswer}.get(kind)
    if schema is None:
        raise HTTPException(404, 'Chat session does not accept answers')
    receipt = await commands.answer(db, session_id, turn_id, owner, command_for(schema, body), conversation_generation)
    return success_response(receipt, code=202)


@router.get('/{kind}/{session_id}/events', operation_id='chat_bound_events',
            response_class=SessionEventStream, response_model=ChatEvent, responses=EVENT_RESPONSES)
async def subscribe_bound(kind: ChatSessionKind, session_id: str, db: Database,
                          after: Annotated[int, Query(ge=0)] = 0,
                          last_event_id: Annotated[int, Header(ge=0)] = 0, follow: bool = True):
    """Stream committed events from a bound session."""
    owner = await typed_session_owner(db, kind, session_id)
    cursor = max(after, last_event_id)
    kind, project = owner
    access = db.access
    await db.rollback()  # Release the lookup connection before opening a page reader.

    async def read_page(cursor):
        async with event_reader(access) as reader:
            if await typed_session_owner(reader, kind, session_id) != owner:
                raise HTTPException(404, 'Chat session not found')
            if kind == 'storyboard':
                return await storyboard_event_page(reader, session_id, cursor)
            if kind == 'canvas':
                return await CanvasAssistant(reader, project or '').events(session_id, cursor)
            if kind in ('image', 'video'):
                return await media_event_page(reader, session_id, cursor)
            return await session_event_page(reader, session_id, cursor)

    return await session_event_stream(read_page, cursor, follow=follow)


@router.get('/{kind}/{session_id}/snapshot', operation_id='chat_bound_snapshot',
            response_model=ApiResponse[ChatSessionSnapshot])
async def bound_snapshot(kind: ChatSessionKind, session_id: str, db: Database, response: Response,
                         page: Annotated[int, Query(ge=1)] = 1,
                         page_size: Annotated[int, Query(ge=1, le=100)] = 50):
    """Return the public checkpoint and history for the bound session."""
    response.headers['Cache-Control'] = 'no-store'
    owner = await typed_session_owner(db, kind, session_id)
    return success_response(await session_snapshot(db, owner, session_id, page, page_size))


@router.post('/{kind}/{session_id}/compact', operation_id='chat_bound_compact', response_model=ApiResponse[bool],
             responses={409: {'description': '会话已变化、压缩未结束、请求待核实或额度不足'}})
async def compact_bound_session(kind: ChatSessionKind, session_id: str, db: Database,
                                conversation_generation: ConversationGenerationHeader = 0):
    """Summarize older model history and report whether compaction changed it."""
    owner = await typed_session_owner(db, kind, session_id, 'execute')
    return success_response(await commands.compact(db, session_id, owner, conversation_generation))


@router.post('/{kind}/{session_id}/reset', operation_id='chat_bound_reset', response_model=ApiResponse[ChatSessionSnapshot],
             responses={409: {'description': '会话已变化或仍有未结束的轮次或任务'}})
async def reset_bound_session(kind: ChatSessionKind, session_id: str, db: Database,
                              conversation_generation: ConversationGenerationHeader = 0):
    """Permanently replace the observed conversation at its bound session address."""
    owner = await typed_session_owner(db, kind, session_id, 'update')
    return success_response(await commands.reset(db, session_id, owner, conversation_generation))

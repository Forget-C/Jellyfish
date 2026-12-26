"""Bind laboratory generation tools to the active turn and the durable media task."""
import asyncio
import json
from datetime import UTC, datetime

from fastapi import HTTPException
from langchain.tools import ToolRuntime, tool
from langchain_core.messages import ToolMessage
from sqlalchemy import select

from app.core.contracts.generation import (
    GenerationCommand, GenerationDelivery, GenerationModality, GenerationOperation,
    GenerationSubmitRequest, GenerationTarget, GenerationTargetKind, ImageGenerationOperationInput, VideoGenerationOperationInput,
)
from app.core.contracts.media import ImageMediaInput, MediaReference, VideoFrameMediaReferences, VideoMediaInput
from app.core.contracts.storage import StorageFailure
from app.models.experiment_sessions import ExperimentMessage, ExperimentSession, ExperimentSessionEvent
from app.models.task import Task, TaskOutput
from app.schemas.interaction import ChatToolCall
from app.services.generation_canvas.assistant_media import resolve_assistant_media
from app.services.generation.gate import GenerationEntityGate
from app.services.generation.submission import GenerationSubmitter
from app.services.studio.experiment_messages import (
    LAB_TOOL_RESULTS_KEY, ExperimentMessageDraft, append_experiment_messages, lock_experiment_session, read_experiment_messages,
)
from app.services.studio.media_receipts import media_task_receipts, publish_media_fact, recorded_media_task_receipt
from app.services.studio.session_events import append_session_event
from app.services.task_queries import TaskQueries


from app.services.chat.artifact_revisions import historical_artifacts, user_turn, verify_inspected_outputs, verify_revision_source
from app.services.chat.turn_recovery import record_acceptance
from app.services.chat.lab_access import admit_task_tool, admit_turn_tool, verify_member
from app.services.studio.experiment_access import require_experiment
from app.services.chat.tool_calls import TOOL_EVENTS, advance_tool_call


_FRAME_UNAVAILABLE = '首帧图片不可用，视频未提交。请核对图片任务状态或重新选择可用的首帧。'


class ChatTurnStopped(Exception):
    """The active tool loop was ended through the session stop operation."""


async def _verify_turn_frame(db, session, file_id):
    """同轮首帧必须仍是原工具已归档的同一份输出。"""
    turn = await user_turn(db, session.id, session.active_turn)
    matches = [(key, result['task_id']) for key, result in turn.payload.get(LAB_TOOL_RESULTS_KEY, {}).items()
               if file_id in result.get('artifact_ids', ())]
    if len(matches) != 1:
        raise HTTPException(422, _FRAME_UNAVAILABLE)
    call_id, task_id = matches[0]
    accepted = session.chat_execution.get('accepted_tasks', {}).get(call_id, {})
    receipt = await recorded_media_task_receipt(db, session.id, session.active_turn, task_id, status='succeeded')
    if not receipt or accepted.get('task_id') != task_id:
        raise HTTPException(422, _FRAME_UNAVAILABLE)
    ordinals = [item.ordinal for item in receipt[1].artifacts
                if item.file_id == file_id and item.media_type == 'image' and not item.deleted]
    current = await db.scalars(select(TaskOutput.ordinal).join(Task, Task.id == TaskOutput.task_id).where(
        Task.id == task_id, Task.status == 'succeeded', Task.target_type == 'experiment_session',
        Task.target_id == session.id, Task.target_removed.is_(False),
        Task.initiator_user_id == session.chat_execution['initiator'], TaskOutput.file_id == file_id,
    ).with_for_update())
    if len(ordinals) != 1 or current.all() != ordinals:
        raise HTTPException(422, _FRAME_UNAVAILABLE)


async def _verify_frame(db, session, file_id, artifacts):
    """跨轮复用核对本轮提供的原归档，同轮生成核对实际交还的工具结果。"""
    selected = [a for a in artifacts if a.file_id == file_id]
    if selected:
        current = await historical_artifacts(db, session.id, session.active_turn, selected_file=file_id)
        if len(selected) != 1 or current != selected or selected[0].modality != 'image':
            raise HTTPException(422, _FRAME_UNAVAILABLE)
    else:
        await _verify_turn_frame(db, session, file_id)
    # 归档映射存在时，实际文件仍可能失效。这里只探读一个字节，完整素材仍由 Worker 加载。
    files = await resolve_assistant_media(db, None, [file_id], lock=True)
    frame = files.get(file_id)
    if not frame or frame.file_type != 'image':
        raise HTTPException(422, _FRAME_UNAVAILABLE)
    try:
        if not await frame.backend.download_file(key=frame.storage_key, max_bytes=1):
            raise HTTPException(422, _FRAME_UNAVAILABLE)
    except StorageFailure as error:
        raise HTTPException(422, _FRAME_UNAVAILABLE) from error


class LaboratoryMediaTools:
    """Keep tool call identity, accepted task and user-visible receipt in the same transaction."""

    def __init__(self, sessions, session_id, turn_id, models, file_ids, owner, conversation_generation, references, artifacts):
        self.sessions = sessions
        self.session_id = session_id
        self.turn_id = turn_id
        self.owner = owner
        self.conversation_generation = conversation_generation
        self.models = models
        self.artifacts = artifacts
        archived = {a.file_id for a in artifacts}
        # 历史产物也作为附件传入时仍需重查原任务。
        self.direct_attachments = frozenset(file_ids) - archived
        self.file_ids = archived.union(file_ids)
        self.references = references
        self._recovered_tool_starts: dict[str, datetime] = {}
        self._continued_waits: set[str] = set()

    async def require_active(self, db):
        await verify_member(db.access)
        session = await lock_experiment_session(db, self.session_id)
        await require_experiment(db, self.session_id, 'chat')
        execution = session.chat_execution or {}
        if (session.active_turn != self.turn_id or execution.get('owner') != self.owner
                or execution.get('initiator') != db.access.principal.user.user_id):
            raise ChatTurnStopped()
        await verify_inspected_outputs(db, session)
        return session

    async def report_tool(self, **fields):
        """Persist one lightweight transition while this execution owns the turn."""
        call = ChatToolCall(**fields)
        async with self.sessions.begin() as db:
            try:
                await self.require_active(db)
                live = True
            except ChatTurnStopped:
                session = await db.get(ExperimentSession, self.session_id)
                if session is None or session.conversation_generation != self.conversation_generation:
                    return
                stopped = await db.scalar(select(ExperimentSessionEvent.cursor).where(
                    ExperimentSessionEvent.session_id == self.session_id,
                    ExperimentSessionEvent.turn_id == self.turn_id,
                    ExperimentSessionEvent.kind == 'turn.stopped',
                ).limit(1))
                if stopped is None:
                    return
                live = False
            await self._append_tool(db, call, live=live)

    async def _latest_tool(self, db, call_id):
        payload = await db.scalar(select(ExperimentSessionEvent.payload).where(
            ExperimentSessionEvent.session_id == self.session_id,
            ExperimentSessionEvent.turn_id == self.turn_id,
            ExperimentSessionEvent.payload['id'].as_string() == call_id,
            ExperimentSessionEvent.kind.in_(TOOL_EVENTS),
        ).order_by(ExperimentSessionEvent.cursor.desc()).limit(1))
        return ChatToolCall.model_validate(payload) if payload else None

    async def pause_tool(self, db, session, call_id):
        """Freeze the current segment in the same transaction that publishes the question."""
        await admit_turn_tool(db, session, self, value='effect', question_id=call_id)
        previous = await self._latest_tool(db, call_id)
        if previous and previous.active_since:
            elapsed = max(0, round((datetime.now(UTC) - previous.active_since).total_seconds() * 1000))
            await self._append_tool(db, ChatToolCall(id=call_id, name=previous.name, state='paused',
                                                    started_at=previous.active_since, duration_ms=elapsed),
                                    live=True, previous=previous)

    async def _append_tool(self, db, update, *, live, previous=None):
        if previous is None:
            previous = await self._latest_tool(db, update.id)
        if live and update.state == 'started' and previous and previous.state == 'started' and previous.active_since:
            # 使用原开始事件匹配后续回执，中断期间是否持续等待还要核对正式任务。
            self._recovered_tool_starts[update.id] = previous.active_since
            return
        recovered = self._recovered_tool_starts.pop(update.id, None)
        if recovered:
            update = update.model_copy(update={'started_at': recovered})
        if call := advance_tool_call(previous, update, live=live):
            if recovered:
                # 普通工具中断后无法证明旧段耗时，不能把停机空档显示成工具工作。
                duration = None
                if update.id in self._continued_waits:
                    duration = (previous.duration_ms or 0) + max(0, round((datetime.now(UTC) - recovered).total_seconds() * 1000))
                call = call.model_copy(update={'duration_ms': duration})
            await append_session_event(db, self.session_id, self.turn_id, f'tool.{call.state}', {
                **call.model_dump(mode='json'),
                'occurred_at': datetime.now(UTC).isoformat(),
            })

    async def execute(self, call_id, name, modality, request, submit_only, *, source=None):
        identity = {'turn_id': self.turn_id, 'tool_call_id': call_id, 'tool': name, 'model_id': request.model_id,
                    'parameters': request.operation_input.model_dump(mode='json', exclude_none=True)}
        if source:
            identity.update(source_file_id=source.file_id, source_task_id=source.task_id, source_ordinal=source.ordinal)
        async with self.sessions.begin() as db:
            session = await self.require_active(db)
            row = await db.scalar(select(ExperimentMessage).where(
                ExperimentMessage.session_id == self.session_id, ExperimentMessage.role == 'task',
                ExperimentMessage.payload['turn_id'].as_string() == self.turn_id,
                ExperimentMessage.payload['tool_call_id'].as_string() == call_id))
            if row is None:
                if source:
                    await verify_revision_source(db, self.session_id, source, request)
                elif isinstance(request.media, VideoMediaInput) and request.media.frames.first:
                    frame_id = request.media.frames.first.file_id
                    if frame_id not in self.direct_attachments:
                        await _verify_frame(db, session, frame_id, self.artifacts)
                await admit_task_tool(db, session, self, media_kind=None if source else modality.value)
                args = GenerationCommand(
                    modality=modality, operation=GenerationOperation(request.operation_input.kind),
                    delivery=GenerationDelivery.async_polling,
                    target=GenerationTarget(kind=GenerationTargetKind.experiment_session, entity_id=self.session_id),
                    request=request)
                accepted = await GenerationSubmitter(entity_gate=GenerationEntityGate()).submit_async(db, args)
                task_id = accepted.task_id
                await record_acceptance(db, session, call_id, task_id)
                messages = await append_experiment_messages(db, session_id=self.session_id, drafts=[ExperimentMessageDraft(
                    role='task', task_id=task_id, content=name,
                    payload={**identity, 'modality': modality.value, 'submit_only': submit_only})])
                await db.flush()
                rows = await read_experiment_messages(db, messages, include_media_receipts=True)
                await publish_media_fact(db, task_id, self.session_id, messages=rows)
            else:
                task_id = row.task_id
                submit_only = row.payload.get('submit_only', submit_only)
            if submit_only:
                accepted = await recorded_media_task_receipt(db, self.session_id, self.turn_id, task_id, status='queued')
                if accepted:
                    return {**identity, **accepted[1].model_dump(mode='json')}
        while True:
            async with self.sessions.begin() as db:
                await self.require_active(db)
                results = await TaskQueries(db).results([task_id])
                receipt = (await media_task_receipts(db, results))[task_id]
                if submit_only or receipt.status in ('succeeded', 'cancelled', 'failed'):
                    public = {**identity, **receipt.model_dump(mode='json')}
                    self.references.update(item.file_id for item in receipt.artifacts if not item.deleted)
                    self.file_ids.update(item.file_id for item in receipt.artifacts if item.media_type == 'image' and not item.deleted)
                    if receipt.status in ('failed', 'cancelled'):
                        return ToolMessage(content=json.dumps(public), name=name, tool_call_id=call_id, status='error')
                    return public
            if call_id in self._recovered_tool_starts:
                self._continued_waits.add(call_id)
            await asyncio.sleep(0.3)

    def image(self):
        @tool
        async def generate_image(runtime: ToolRuntime, prompt: str, count: int = 1,
                                 reference_file_ids: list[str] | None = None, size: str | None = None,
                                 target_ratio: str | None = None, resolution_profile: str | None = None,
                                 seed: int | None = None, watermark: bool | None = None,
                                 submit_only: bool = False):
            """Generate images from a prompt and optional attached image IDs. Wait for files unless the user asks only to submit."""
            if not self.models.image:
                raise HTTPException(422, 'CHAT_IMAGE_MODEL_REQUIRED')
            ids = reference_file_ids or []
            if any(file_id not in self.file_ids for file_id in ids):
                raise HTTPException(422, 'Unknown image reference')
            request = GenerationSubmitRequest(
                model_id=self.models.image, execution_prompt=prompt,
                media=ImageMediaInput(references=[MediaReference(file_id=value, media_kind='image', ordinal=index)
                                                  for index, value in enumerate(ids)]) if ids else None,
                operation_input=ImageGenerationOperationInput(count=count, size=size, target_ratio=target_ratio,
                    resolution_profile=resolution_profile, seed=seed, watermark=watermark))
            return await self.execute(runtime.tool_call_id, 'generate_image', GenerationModality.image, request, submit_only)

        return generate_image

    def video(self):
        @tool
        async def generate_video(runtime: ToolRuntime, prompt: str, first_frame_id: str | None = None,
                                 seconds: int | None = None, ratio: str = '16:9',
                                 resolution: str | None = None, audio: bool | None = None,
                                 seed: int | None = None, submit_only: bool = False):
            """Generate a video. Pass the attached image ID as first_frame_id to animate it. Wait for the file unless asked only to submit."""
            if not self.models.video:
                raise HTTPException(422, 'CHAT_VIDEO_MODEL_REQUIRED')
            media = None
            if first_frame_id is not None:
                if first_frame_id not in self.file_ids:
                    raise HTTPException(422, _FRAME_UNAVAILABLE)
                media = VideoMediaInput(frames=VideoFrameMediaReferences(
                    first=MediaReference(file_id=first_frame_id, media_kind='image')))
            request = GenerationSubmitRequest(
                model_id=self.models.video, execution_prompt=prompt, media=media,
                operation_input=VideoGenerationOperationInput(
                    ratio=ratio, seconds=seconds, resolution=resolution, audio=audio, seed=seed))
            return await self.execute(runtime.tool_call_id, 'generate_video', GenerationModality.video, request, submit_only)

        return generate_video


def observe_rejected_tool(media):
    """Record tool validation failures even when no generation task was accepted."""
    from langchain.agents.middleware import wrap_tool_call

    async def record(call, detail):
        async with media.sessions.begin() as db:
            await media.require_active(db)
            prior = await db.scalar(select(ExperimentMessage.id).where(
                ExperimentMessage.session_id == media.session_id,
                ExperimentMessage.payload['turn_id'].as_string() == media.turn_id,
                ExperimentMessage.payload['tool_call_id'].as_string() == call['id'],
            ).limit(1))
            if prior:
                return
            identity = {'tool_call_id': call['id'], 'tool': call['name']}
            messages = await append_experiment_messages(db, session_id=media.session_id, drafts=[ExperimentMessageDraft(
                role='assistant', content=detail, status='failed',
                payload={**identity, 'turn_id': media.turn_id, 'tool_error': True})])
            await db.flush()
            failed, = await read_experiment_messages(db, messages)
            await append_session_event(db, media.session_id, media.turn_id, 'message.recorded',
                                       {'message': failed.model_dump(mode='json')})

    @wrap_tool_call
    async def observe(request, handler):
        try:
            message = await handler(request)
        except HTTPException as exc:
            await record(request.tool_call, exc.detail if isinstance(exc.detail, str) else 'Tool request failed')
            raise
        except ValueError:
            await record(request.tool_call, 'Invalid tool arguments')
            raise
        if getattr(message, 'status', None) == 'error':
            await record(request.tool_call, 'Invalid tool arguments')
        return message
    return observe

"""Store LangGraph checkpoints for the one leased request on each canvas."""

import asyncio
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from hashlib import sha256
import logging
from zlib import compress, decompress

from fastapi import HTTPException
from langchain_core.messages import BaseMessage
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.checkpoint.serde.jsonplus import JsonPlusSerializer
from sqlalchemy import select, update
from sqlalchemy.exc import DBAPIError

from app.models.canvas_assistant import CanvasAssistantEvent, CanvasAssistantSession, CanvasAssistantTurn
from app.schemas.canvas_assistant import CanvasAssistantExchange, CanvasAssistantProgress
from app.schemas.interaction import ChatToolCall
from app.services.chat.tool_calls import TOOL_EVENTS, advance_tool_call
from app.services.generation_canvas.assistant_events import CARDS_READ, append_custom_event, publish_events, publish_skill_event, publish_tool_event, tool_call_read

CHECKPOINT_FULL = 'Canvas assistant checkpoint exceeds the turn limit'
CHECKPOINT_LIMIT = 8 * 1024 * 1024
CHECKPOINT_DATA_LIMIT = 32 * 1024 * 1024
MEDIA_KEY = '__jellyfish_canvas_checkpoint_media__'


logger = logging.getLogger(__name__)


def assistant_lease_now():
    """Return the process UTC clock used by assistant lease comparisons."""
    return datetime.now(UTC).replace(tzinfo=None)


LEASE_HEARTBEAT_SECONDS = 15


@asynccontextmanager
async def assistant_lease_heartbeat(db, canvas_id, owner, lease_seconds):
    """Keep a live turn owned even while no model tokens or tool events arrive."""
    sessions = db.access.sessions()
    execution = asyncio.current_task()

    async def renew():
        while True:
            await asyncio.sleep(LEASE_HEARTBEAT_SECONDS)
            now = assistant_lease_now()
            try:
                async with sessions.begin() as session:
                    result = await session.execute(update(CanvasAssistantSession).where(
                        CanvasAssistantSession.canvas_id == canvas_id,
                        CanvasAssistantSession.pending_token == owner,
                        CanvasAssistantSession.pending_until > now,
                    ).values(pending_until=now + timedelta(seconds=lease_seconds)))
            except DBAPIError:
                logger.warning('Canvas assistant lease renewal failed, will retry')
                continue
            if not result.rowcount:
                if execution:
                    execution.cancel()
                return

    task = asyncio.create_task(renew())
    try:
        yield
    finally:
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)


class CheckpointMediaUnavailable(ValueError):
    """A previously resolved media block cannot be reconstructed unchanged."""


class CanvasCheckpointSerializer(JsonPlusSerializer):
    """Keep checkpoint URLs as digests and re-resolve private bytes on retry."""

    def __init__(self, content, *, redact_missing=False):
        super().__init__()
        self._redact_missing = redact_missing
        urls = (
            block[block['type']].get('url') for block in content
            if isinstance(block, dict) and block.get('type') in ('image_url', 'video_url', 'audio_url')
        ) if isinstance(content, list) else ()
        self._media = {sha256(url.encode()).hexdigest(): url for url in urls if url and url.startswith('data:')}

    def _map_media(self, value, *, restore):
        if isinstance(value, BaseMessage):
            return value.model_copy(update={'content': self._map_media(value.content, restore=restore)})
        if isinstance(value, dict):
            if restore and MEDIA_KEY in value and len(value) == 1:
                url = self._media.get(value[MEDIA_KEY])
                if url is None and not self._redact_missing:
                    raise CheckpointMediaUnavailable('Assistant checkpoint media has changed')
                return url if url is not None else value
            return {key: self._map_media(item, restore=restore) for key, item in value.items()}
        if isinstance(value, (list, tuple)):
            mapped = [self._map_media(item, restore=restore) for item in value]
            return tuple(mapped) if isinstance(value, tuple) else mapped
        if not restore and isinstance(value, str) and value.startswith('data:'):
            digest = sha256(value.encode()).hexdigest()
            if digest in self._media:
                return {MEDIA_KEY: digest}
        return value

    def dumps_typed(self, obj):
        return super().dumps_typed(self._map_media(obj, restore=False))

    def loads_typed(self, data):
        return self._map_media(super().loads_typed(data), restore=True)


class CanvasGraphSnapshot(InMemorySaver):
    """Serialize the graph state with private media replaced by evidence digests."""

    def __init__(self, request_id, snapshot, content=None, *, redact_missing=False):
        super().__init__(serde=CanvasCheckpointSerializer(content, redact_missing=redact_missing))
        self._serialize = JsonPlusSerializer()
        self.config = {'configurable': {'thread_id': request_id}}
        if snapshot:
            self._restore(snapshot)

    def _restore(self, snapshot):
        codec, payload = snapshot.split(b'\0', 1)
        storage, writes, blobs = self._serialize.loads_typed((codec.decode(), decompress(payload)))
        for thread, namespaces in storage.items():
            self.storage[thread].update(namespaces)
        for key, inner in writes:
            self.writes[tuple(key)] = {tuple(index): value for index, value in inner}
        self.blobs.update((tuple(key), value) for key, value in blobs)

    def snapshot(self):
        """Encode the bounded graph checkpoint for durable storage."""
        payload = (self.storage, [(key, list(inner.items())) for key, inner in self.writes.items()], list(self.blobs.items()))
        codec, data = self._serialize.dumps_typed(payload)
        if len(data) > CHECKPOINT_DATA_LIMIT:
            raise HTTPException(422, CHECKPOINT_FULL)
        snapshot = codec.encode() + b'\0' + compress(data, 1)
        if len(snapshot) > CHECKPOINT_LIMIT:
            raise HTTPException(422, CHECKPOINT_FULL)
        return snapshot


class CanvasCheckpointer(CanvasGraphSnapshot):
    """Flush the pinned LangGraph saver state before releasing each step."""

    def __init__(self, db, canvas_id, request_id, token, snapshot, content, *, access, execution_budget=None):
        super().__init__(request_id, snapshot, content)
        self.access = access
        self._sessions = db.access.sessions()
        self._canvas_id, self._token = canvas_id, token
        self._lock = access.progress_lock
        self._execution_budget = execution_budget

    @staticmethod
    async def _commit(db):
        """Let an in-flight database commit settle before cancellation unwinds the request."""
        commit = asyncio.create_task(db.commit())
        try:
            await asyncio.shield(commit)
        except asyncio.CancelledError:
            await asyncio.gather(commit, return_exceptions=True)
            raise

    async def _flush(self):
        async with self._sessions() as db:
            snapshot = self.snapshot()
            result = await db.execute(update(CanvasAssistantSession).where(
                CanvasAssistantSession.canvas_id == self._canvas_id,
                CanvasAssistantSession.pending_token == self._token,
            ).values(pending_checkpoint=snapshot).execution_options(synchronize_session=False))
            await self._commit(db)
            if not result.rowcount:
                raise HTTPException(409, 'Canvas assistant reply lease expired')

    async def report_tool(self, *, recovered=False, **call):
        """Commit a public tool identity before the next model step."""
        async with self._lock, self._sessions() as db:
            session = await db.get(CanvasAssistantSession, self._canvas_id, with_for_update=True, populate_existing=True)
            if session is None:
                return
            turn_id = self.config['configurable']['thread_id']
            live = session.pending_token == self._token
            if not live:
                ended = await db.get(CanvasAssistantTurn, (self._canvas_id, turn_id), populate_existing=True)
                if ended is None or not ended.stopped:
                    return
            event = await db.scalar(select(CanvasAssistantEvent).where(
                CanvasAssistantEvent.canvas_id == self._canvas_id, CanvasAssistantEvent.source_id == turn_id,
                CanvasAssistantEvent.kind.in_(TOOL_EVENTS), CanvasAssistantEvent.payload['id'].as_string() == call['id'],
            ).order_by(CanvasAssistantEvent.cursor.desc()).limit(1))
            previous = tool_call_read(event) if event else None
            if recovered:
                if not live or not previous or previous.state != 'started' or previous.name != call['name']:
                    return
                call['started_at'] = previous.active_since
            if transition := advance_tool_call(previous, ChatToolCall.model_validate(call), live=live):
                publish_tool_event(db, session, turn_id, transition)
                await self._commit(db)

    async def report_skill_load(self, load):
        """Commit a skill load while this execution owns the canvas turn lease."""
        async with self._lock, self._sessions() as db:
            session = await db.get(CanvasAssistantSession, self._canvas_id, with_for_update=True, populate_existing=True)
            if session is None or session.pending_token != self._token:
                raise HTTPException(409, 'Canvas assistant reply lease expired')
            publish_skill_event(db, session, session.pending_request['command']['request_id'], load)
            await self._commit(db)

    async def report_custom_event(self, kind, payload):
        """Append a declared fact while this execution owns the turn lease."""
        async with self._lock, self._sessions() as db:
            session = await db.get(CanvasAssistantSession, self._canvas_id, with_for_update=True, populate_existing=True)
            if session is None or session.pending_token != self._token:
                raise HTTPException(409, 'Canvas assistant reply lease expired')
            await append_custom_event(db, session, session.pending_request['command']['request_id'], kind, payload)
            await self._commit(db)

    async def bind_tool(self, call_id, digest, *, outcome=None):
        """Bind each turn-local ID before dispatch, retaining unfinished calls across takeover."""
        async with self._lock, self._sessions() as db:
            session = await db.get(CanvasAssistantSession, self._canvas_id, with_for_update=True, populate_existing=True)
            if session is None or session.pending_token != self._token:
                raise HTTPException(409, 'Canvas assistant reply lease expired')
            pending = session.pending_request
            bindings = pending.get('tool_bindings', {})
            prior = bindings.get(call_id)
            if prior and prior['digest'] != digest:
                return {'conflict': True}
            if not prior and call_id in pending.get('tool_results', {}):
                # Older receipts have no proof of the original arguments.
                return {'conflict': True}
            if prior and outcome is None and not prior.get('paused'):
                # An evidence call can be charged before its result reaches the graph.
                executed = pending['execution_progress'].get('tools', {}).values()
                if ('reply' not in prior and call_id not in pending.get('tool_results', {})
                        and any(item.get('tool_call_id') == call_id for item in executed)):
                    raise HTTPException(409, 'Canvas tool result is unavailable')
                return prior
            binding = {'digest': digest, **(outcome or {})}
            session.pending_request = {**pending, 'tool_bindings': {**bindings, call_id: binding}}
            await self._commit(db)
            return {}

    async def save_tool_result(self, call_id: str, content: str | dict, observed_cards=(), *, preview=None):
        """Save the result receipt and publish only its public read coverage."""
        async with self._lock, self._sessions() as db:
            session = await db.get(CanvasAssistantSession, self._canvas_id, with_for_update=True, populate_existing=True)
            if session is None or session.pending_token != self._token:
                raise HTTPException(409, 'Canvas assistant reply lease expired')
            pending = session.pending_request
            results = pending.get('tool_results', {})
            if call_id in results:
                return results[call_id]
            session.pending_request = {**pending, 'tool_results': {**results, call_id: content}}
            if preview is not None:
                self._save_preview(session, preview)
            if observed_cards:
                await append_custom_event(db, session, pending['command']['request_id'], CARDS_READ, {'cards': observed_cards})
            await self._commit(db)
            return content

    async def report_progress(self, **changes):
        """Commit observed facts only while this execution owns the turn lease."""
        if "reply" in changes or "finished_task" in changes:
            await self.access.verify()
        async with self._lock, self._sessions() as db:
            session = await db.get(CanvasAssistantSession, self._canvas_id, with_for_update=True, populate_existing=True)
            if session is None or session.pending_token != self._token:
                await db.rollback()
                raise HTTPException(409, 'Canvas assistant reply lease expired')
            pending = session.pending_request
            previous = pending.get('progress') or {}
            active_tasks = dict(previous.get('active_tasks', {}))
            if task := changes.pop('started_task', None):
                active_tasks[task[0]] = task[1]
            if completed := changes.pop('finished_task', None):
                active_tasks.pop(completed['id'], None)
                changes['subtasks'] = [*previous.get('subtasks', []), completed]
            if (phase := changes.get('phase')) and phase != previous.get('phase'):
                changes['phase_started_at'] = {**previous.get('phase_started_at', {}), phase: datetime.now(UTC)}
            if self._execution_budget:
                changes['execution_budget'] = self._execution_budget.view()
            progress = CanvasAssistantProgress.model_validate({
                **previous, **changes, 'active_tasks': active_tasks, 'streaming': True,
                'request_id': pending['command']['request_id'], 'model_id': pending['model_id'],
            })
            value = progress.model_dump(mode='json')
            if previous != value:
                session.pending_request = {**pending, 'progress': value}
                event = 'message.updated' if 'reply' in changes else 'turn.progress'
                # Keep the append base in the immutable event so replay needs no prior subscription.
                base = (previous.get('reply') or '') if event == 'message.updated' else ''
                publish_events(db, session, CanvasAssistantExchange(
                    request_id=progress.request_id, text=pending['command']['text'], sequence=session.sequence + 1,
                    model_id=progress.model_id, reply=base if (progress.reply or '').startswith(base) else '', progress=progress,
                ), event)
            await self._commit(db)

    async def save_canvas_preview(self, preview):
        """Retain server-validated plans separately from model ToolMessage data."""
        async with self._lock, self._sessions() as db:
            session = await db.get(CanvasAssistantSession, self._canvas_id, with_for_update=True, populate_existing=True)
            if session is None or session.pending_token != self._token:
                raise HTTPException(409, 'Canvas assistant reply lease expired')
            self._save_preview(session, preview)
            await self._commit(db)

    async def correction_receipt(self, key, reply=None):
        """外发前占用本轮修正或复核名额，未收到答复时恢复只能报告未知。"""
        await self.access.verify()
        async with self._lock, self._sessions() as db:
            session = await db.get(CanvasAssistantSession, self._canvas_id, with_for_update=True, populate_existing=True)
            if session is None or session.pending_token != self._token:
                raise HTTPException(409, 'Canvas assistant reply lease expired')
            pending = session.pending_request
            receipts = pending.get('prompt_corrections', {})
            if key in receipts and reply is None:
                return receipts[key]
            # 同一轮接管可读原回执。关联重试只继承占位，不复制或再次发送旧正文。
            progress = pending['execution_progress']
            attempts = progress.get('prompt_attempts', [])
            if reply is None:
                if key in attempts:
                    return ''
                progress = {**progress, 'prompt_attempts': [*attempts, key]}
            session.pending_request = {**pending, 'execution_progress': progress,
                                       'prompt_corrections': {**receipts, key: reply or ''}}
            await self._commit(db)
            return reply

    @staticmethod
    def _save_preview(session, preview):
        # 工具与正文预演共用问题历史，终态归档时只需保留进展中的次数与诊断。
        pending = session.pending_request
        value = preview.model_dump(mode='json')
        progress = {**pending['execution_progress'], 'attempt_state': value['attempt_state']}
        session.pending_request = {**pending, 'validated_preview': value, 'execution_progress': progress}

    async def save_delegation(self, identity, receipt):
        """Commit one completed specialist result while this turn still owns its lease."""
        async with self._lock, self._sessions() as db:
            session = await db.get(CanvasAssistantSession, self._canvas_id, with_for_update=True, populate_existing=True)
            if session is None or session.pending_token != self._token:
                await db.rollback()
                raise HTTPException(409, 'Canvas assistant reply lease expired')
            pending = session.pending_request
            responses = dict(pending.get('specialist_responses', {}))
            responses.pop(identity, None)
            session.pending_request = {**pending, 'specialist_responses': responses,
                                       'delegations': {**pending.get('delegations', {}), identity: receipt}}
            await self._commit(db)

    async def aput(self, config, checkpoint, metadata, new_versions):
        async with self._lock:
            current = self.put(config, checkpoint, metadata, new_versions)
            await self._flush()
            return current

    async def aput_writes(self, config, writes, task_id, task_path=''):
        async with self._lock:
            self.put_writes(config, writes, task_id, task_path)
            await self._flush()

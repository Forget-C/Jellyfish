"""Retain the laboratory's model-facing tool result with its originating turn."""
import json
from typing import Annotated, Literal

from langchain.agents.middleware import wrap_tool_call
from langchain.tools import tool
from langchain_core.messages import ToolMessage
from pydantic import Field
from sqlalchemy import select

from app.models.experiment_sessions import ExperimentMessage
from app.services.chat.artifact_revisions import user_turn
from app.services.chat.media_tools import ChatTurnStopped
from app.services.chat.tool_results import present_tool_result, tool_result_fits, tool_result_token_limit
from app.services.generation_canvas.assistant_media import resolve_assistant_media
from app.services.studio.experiment_messages import LAB_TOOL_RESULTS_KEY
from app.services.studio.media_receipts import media_task_receipts, recorded_media_task_receipt
from app.services.task_queries import TaskQueries


_MEDIA_TOOLS = frozenset({'generate_image', 'generate_video', 'revise_artifact'})
_CAPTURED_TOOLS = _MEDIA_TOOLS | {'inspect_artifact', 'read_tool_result'}
_TASK_TOOL_IDENTITY = frozenset({'turn_id', 'tool_call_id', 'tool', 'model_id', 'parameters', 'source_file_id'})


def _json(value):
    return json.dumps(value, ensure_ascii=False)


async def _save_tool_result(media, call_id, record, raw):
    async with media.sessions.begin() as db:
        await media.require_active(db)
        turn = await user_turn(db, media.session_id, media.turn_id)
        if record.get('summarized') and (task_id := record.get('task_id')):
            recorded = await recorded_media_task_receipt(
                db, media.session_id, media.turn_id, task_id, status=record.get('receipt_status'),
            )
            if recorded:
                record['receipt_cursor'] = recorded[0]
            else:
                # Older turns may lack the corresponding historical event.
                record['original'] = raw
        turn.payload = {**turn.payload, LAB_TOOL_RESULTS_KEY: {
            **turn.payload.get(LAB_TOOL_RESULTS_KEY, {}), call_id: record,
        }}


def _analysis_result(raw, call, status, reference, max_input_tokens):
    file_id = call['args'].get('file_id')
    receipt = {'status': 'failed' if status == 'error' else 'succeeded',
               'file_id': file_id, 'result_reference': reference}
    content = present_tool_result(
        raw, max_input_tokens=max_input_tokens,
        summarize=lambda: _json({**receipt, 'characters': len(raw), 'excerpt': raw[:320]}),
        fallback=lambda: _json({**receipt, 'summary_unavailable': True}),
    )
    return {'content': content, 'file_id': file_id, **({'original': raw} if raw != content else {})}


def _media_result(raw, status, reference, max_input_tokens):
    try:
        data = json.loads(raw)
    except ValueError:
        data = {}
    data = data if isinstance(data, dict) else {}
    artifacts = [{'file_id': item['file_id'], 'media_type': item['media_type']}
                 for item in (data.get('artifacts') or ()) if not item.get('deleted')]
    receipt_status = data.get('status', 'failed' if status == 'error' else 'succeeded')
    receipt = {'status': receipt_status, 'task_id': data.get('task_id'), 'result_reference': reference}
    content = present_tool_result(
        raw, max_input_tokens=max_input_tokens,
        summarize=lambda: _json({**receipt, 'artifacts': artifacts, 'model_id': data.get('model_id'),
                                 'source_file_id': data.get('source_file_id'), 'accepted_at_ms': data.get('accepted_at_ms'),
                                 'error': str(data.get('error') or '')[:160]}),
        fallback=lambda: _json({**receipt, 'summary_unavailable': True}),
    )
    return {'content': content, 'task_id': receipt['task_id'], 'receipt_status': receipt_status,
            'summarized': raw != content,
            'artifact_ids': [item['file_id'] for item in artifacts if item['media_type'] == 'image']}


def capture_lab_tool_results(media, max_input_tokens):
    """Journal laboratory results before the graph or framework can replace them."""
    @wrap_tool_call
    async def capture(request, handler):
        call = request.tool_call
        if call['name'] not in _CAPTURED_TOOLS:
            return await handler(request)
        async with media.sessions.begin() as db:
            await media.require_active(db)
            turn = await user_turn(db, media.session_id, media.turn_id)
            saved = turn.payload.get(LAB_TOOL_RESULTS_KEY, {}).get(call['id'])
        if saved:
            media.file_ids.update(saved.get('artifact_ids', ()))
            return ToolMessage(content=saved['content'], status=saved['status'],
                               name=call['name'], tool_call_id=call['id'])
        result = await handler(request)
        if not isinstance(result, ToolMessage) or not isinstance(result.content, str):
            return result
        reference = {'turn_id': media.turn_id, 'tool_call_id': call['id']}
        if call['name'] == 'inspect_artifact':
            record = _analysis_result(result.content, call, result.status, reference, max_input_tokens)
        elif call['name'] in _MEDIA_TOOLS:
            record = _media_result(result.content, result.status, reference, max_input_tokens)
        else:
            record = {'content': result.content}
        try:
            await _save_tool_result(
                media, call['id'], {'tool': call['name'], 'status': result.status, **record}, result.content,
            )
        except ChatTurnStopped:
            # A late tool can still publish its terminal event. Only the owner can write context.
            pass
        return result.model_copy(update={'content': record['content']})

    return capture


def _result_fragment(raw, offset, max_input_tokens):
    def encode(end):
        return _json({'status': 'available', 'content': raw[offset:end],
                      'next_offset': end if end < len(raw) else None})

    size = min(max(0, len(raw) - offset), tool_result_token_limit(max_input_tokens))
    while size:
        fragment = encode(offset + size)
        if tool_result_fits(fragment, max_input_tokens):
            return fragment
        size //= 2
    return (encode(len(raw)) if offset >= len(raw)
            else _json({'status': 'unavailable', 'reason': '当前模型输入空间无法容纳结果。'}))


async def _reference_payloads(db, media, turn_id, file_id):
    sequence = ExperimentMessage.sequence
    page_size = 16
    query = select(sequence, ExperimentMessage.payload).where(
        ExperimentMessage.session_id == media.session_id, ExperimentMessage.role == 'user',
    ).order_by(sequence.desc()).limit(page_size)
    if turn_id is not None:
        query = query.where(ExperimentMessage.payload['turn_id'].as_string() == turn_id)
    page = query
    while True:
        rows = (await db.execute(page)).all()
        for _, payload in rows:
            yield payload
        if file_id is None or len(rows) < page_size:
            return
        # An explicit file can belong to an older turn. Advance without loading all history at once.
        page = query.where(sequence < rows[-1][0])


async def _references(db, media, turn_id, file_id, max_input_tokens):
    references = []
    async for payload in _reference_payloads(db, media, turn_id, file_id):
        for call_id, record in reversed(list(payload.get(LAB_TOOL_RESULTS_KEY, {}).items())):
            if record['tool'] == 'read_tool_result' or (file_id is not None and record.get('file_id') != file_id):
                continue
            reference = {'turn_id': payload['turn_id'], 'tool_call_id': call_id, 'tool': record['tool']}
            if 'file_id' in record:
                reference['file_id'] = record['file_id']
            if record.get('task_id'):
                reference['task_id'] = record['task_id']
            if not tool_result_fits(_json({'results': [*references, reference]}), max_input_tokens):
                return _json({'results': references})
            references.append(reference)
    return _json({'results': references})


async def _read_result(db, media, turn_id, result, view):
    task_id = result.get('task_id')
    if view == 'current':
        if not task_id:
            return None
        receipts = await media_task_receipts(db, await TaskQueries(db).results([task_id]))
        return _json(receipts[task_id].model_dump(mode='json')) if task_id in receipts else None
    if source_file := result.get('file_id'):
        if not await resolve_assistant_media(db, None, [source_file]):
            return None
    if not result.get('summarized') or 'original' in result:
        return result.get('original', result['content'])
    if cursor := result.get('receipt_cursor'):
        receipt = await recorded_media_task_receipt(db, media.session_id, turn_id, task_id, cursor=cursor)
        identity = await db.scalar(select(ExperimentMessage.payload).where(
            ExperimentMessage.session_id == media.session_id, ExperimentMessage.task_id == task_id,
        ))
        if receipt and identity:
            return _json({**{key: value for key, value in identity.items() if key in _TASK_TOOL_IDENTITY},
                          **receipt[1].model_dump(mode='json')})
    return None


def lab_result_reader(media, max_input_tokens):
    """Offer bounded exact readback within the owning experiment session."""
    @tool
    async def read_tool_result(turn_id: str | None = None, tool_call_id: str | None = None,
                               file_id: str | None = None, offset: Annotated[int, Field(ge=0)] = 0,
                               view: Literal['original', 'current'] = 'original') -> str:
        """Read a tool result using its turn_id and tool_call_id, advancing next_offset for more text.

        Omit tool_call_id to list recent result references; optionally filter by turn or file.
        For a generation receipt, use view=current to check the task's latest status.
        """
        async with media.sessions.begin() as db:
            await media.require_active(db)
            if not tool_call_id:
                return await _references(db, media, turn_id, file_id, max_input_tokens)
            turn = await user_turn(db, media.session_id, turn_id) if turn_id else None
            result = turn.payload.get(LAB_TOOL_RESULTS_KEY, {}).get(tool_call_id) if turn else None
            raw = await _read_result(db, media, turn_id, result, view) if result else None
        if raw is None:
            return _json({'status': 'unavailable', 'reason': '此会话没有可读取的匹配结果。'})
        return _result_fragment(raw, offset, max_input_tokens)

    return read_tool_result

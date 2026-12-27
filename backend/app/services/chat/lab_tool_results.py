"""Retain the laboratory's model-facing tool result with its originating turn."""
import asyncio
import json
from typing import Annotated, Literal

from fastapi import HTTPException
from langchain.agents.middleware import wrap_tool_call
from langchain.tools import ToolRuntime, tool
from langchain_core.messages import AIMessage, HumanMessage, ToolMessage
from pydantic import Field
from sqlalchemy import select

from app.agent_execution import BudgetLayer, ExecutionBudget, check_budget
from app.models.experiment_sessions import ExperimentMessage
from app.models.task import Task, TaskInput, TaskOutput
from app.services.chat.artifact_revisions import historical_artifacts, user_turn
from app.services.chat.lab_access import admit_turn_tool
from app.services.chat.lab_findings import ReadStalled, lookup, read_feedback
from app.services.chat.lab_operations import load_reply
from app.services.chat.media_tools import ChatTurnStopped
from app.services.chat.turn_recovery import checkpoint_digest
from app.services.chat.tool_results import (
    largest_tool_result_fragment, model_input_tokens, model_message_tokens, present_tool_result,
    tool_result_fits, tool_result_token_limit,
)
from app.services.generation_canvas.assistant_media import resolve_assistant_media
from app.services.studio.experiment_messages import LAB_TOOL_RESULTS_KEY
from app.services.studio.media_receipts import media_task_receipts, recorded_media_task_receipt
from app.services.task_queries import TaskQueries
from app.services.task_visibility import TARGET_COLUMNS, TaskRead, task_reads


_MEDIA_TOOLS = frozenset({'generate_image', 'generate_video', 'revise_artifact'})
_CAPTURED_TOOLS = _MEDIA_TOOLS | {'inspect_artifact', 'read_tool_result', 'simplify_script', 'submit_analysis_task'}
_TASK_TOOL_IDENTITY = frozenset({'turn_id', 'tool_call_id', 'tool', 'model_id', 'parameters', 'source_file_id', 'source_task_id', 'source_ordinal'})


def _json(value):
    return json.dumps(value, ensure_ascii=False)


async def _save_tool_result(media, call_id, record, raw):
    async with media.sessions.begin() as db:
        session = await media.require_active(db)
        if call_id in session.chat_execution.get('nested', {}):
            remaining = dict(session.chat_execution['nested'])
            remaining.pop(call_id)
            session.chat_execution = {**session.chat_execution, 'nested': remaining}
        turn = await user_turn(db, media.session_id, media.turn_id)
        if record['tool'] == 'inspect_artifact' and record['status'] == 'success':
            record['archive'] = session.chat_execution['inspected_outputs'][record['file_id']]
        if record.get('summarized') and (task_id := record.get('task_id')):
            recorded = await recorded_media_task_receipt(
                db, media.session_id, media.turn_id, task_id, status=record.get('receipt_status'),
            )
            if recorded:
                record['receipt_cursor'] = recorded[0]
            else:
                # Older turns may lack the corresponding historical event.
                record['original'] = raw
        _store_results(session, turn, {call_id: record})


def _store_results(session, turn, updates):
    execution = session.chat_execution
    digests = {key: checkpoint_digest(record) for key, record in updates.items()}
    session.chat_execution = {**execution, 'result_digests': {**execution.get('result_digests', {}), **digests}}
    turn.payload = {**turn.payload, LAB_TOOL_RESULTS_KEY: {**turn.payload.get(LAB_TOOL_RESULTS_KEY, {}), **updates}}


def _analysis_result(raw, call, status, reference, max_input_tokens):
    file_id = call['args'].get('file_id')
    receipt = {'status': 'failed' if status == 'error' else 'succeeded',
               'result_reference': reference, 'characters': len(raw)}
    if file_id:
        receipt['file_id'] = file_id

    def summarize():
        if call['name'] == 'simplify_script':
            draft = json.loads(raw)
            return _json({**receipt, 'simplification_summary': draft['simplification_summary'],
                          'excerpt': draft['simplified_script_text'][:320]})
        return _json({**receipt, 'excerpt': raw[:320]})

    content = present_tool_result(
        raw, max_input_tokens=max_input_tokens, summarize=summarize,
        fallback=lambda: _json({**receipt, 'summary_unavailable': True}),
    )
    return {'content': content, **({'file_id': file_id} if file_id else {}),
            **({'original': raw} if raw != content else {})}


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
    # 一轮只能有一笔未决模型请求。前一个嵌套工具完成保存后，再按最新余额核准下一个。
    inference = asyncio.Lock()

    @wrap_tool_call
    async def capture(request, handler):
        if request.tool_call['name'] in ('simplify_script', 'inspect_artifact'):
            async with inference:
                return await dispatch(request, handler)
        return await dispatch(request, handler)

    async def dispatch(request, handler):
        call = request.tool_call
        if call['name'] not in _CAPTURED_TOOLS:
            return await handler(request)
        async with media.sessions.begin() as db:
            await media.require_active(db)
            turn = await user_turn(db, media.session_id, media.turn_id)
            saved = turn.payload.get(LAB_TOOL_RESULTS_KEY, {}).get(call['id'])
        if saved:
            media.references.update(saved.get('artifact_ids', ()))
            if saved.get('file_id'):
                media.references.add(saved['file_id'])
            media.file_ids.update(saved.get('artifact_ids', ()))
            return ToolMessage(content=saved['content'], status=saved['status'],
                               name=call['name'], tool_call_id=call['id'])
        # 框架默认忽略多余参数，不能把指定了不支持的参考用途的任务降为无参考生成。
        if (call['name'] in _MEDIA_TOOLS and request.tool is not None
                and call['args'].keys() - request.tool.args.keys()):
            raise HTTPException(422, '聊天生成不支持本次指定的参数或参考用途')
        result = await handler(request)
        if not isinstance(result, ToolMessage) or not isinstance(result.content, str):
            return result
        reference = {'turn_id': media.turn_id, 'tool_call_id': call['id']}
        if call['name'] in ('inspect_artifact', 'simplify_script'):
            record = _analysis_result(result.content, call, result.status, reference, max_input_tokens)
        elif call['name'] == 'submit_analysis_task' and result.status == 'success':
            receipt = json.loads(result.content)
            record = {'content': result.content, 'task_id': receipt['task_id'], 'receipt_status': receipt['status']}
        elif call['name'] in _MEDIA_TOOLS:
            record = _media_result(result.content, result.status, reference, max_input_tokens)
        else:
            record = {'content': result.content}
            if (call['name'] == 'read_tool_result' and result.status == 'error'
                    and result.content == _json({'status': 'no_progress'})):
                record['stalled'] = True
            if call['name'] == 'read_tool_result' and result.status == 'success':
                record['lookup'] = read_feedback(
                    turn.payload.get(LAB_TOOL_RESULTS_KEY, {}), call['args'], result.content,
                )
        try:
            await _save_tool_result(
                media, call['id'], {'tool': call['name'], 'status': result.status, **record}, result.content,
            )
        except ChatTurnStopped:
            # A late tool can still publish its terminal event. Only the owner can write context.
            pass
        return result.model_copy(update={'content': record['content']})

    return capture


class LaboratoryContextLimit(Exception):
    """Preserve the model's existing prose and the first unread offset of blocked results."""

    def __init__(self, messages, reads):
        self.prose = '\n\n'.join(dict.fromkeys(message.text for message in messages
                                              if isinstance(message, AIMessage) and message.tool_calls and message.text))
        scopes = []
        for read in reads:
            arguments = read['args']
            if tool_id := arguments.get('tool_call_id'):
                turn = str(arguments.get('turn_id') or '')[:80]
                scopes.append(f"轮次 {turn} 的工具结果 {str(tool_id)[:80]} 自字符偏移量 {arguments.get('offset', 0)} 起")
            else:
                source = arguments.get('file_id') or arguments.get('turn_id') or '本会话'
                scopes.append(f"{str(source)[:80]} 的工具结果索引自偏移量 {arguments.get('offset', 0)} 起")
        self.notice = '未完成范围：' + '、'.join(dict.fromkeys(scopes or ['本轮对工具结果的后续分析'])) + '。'
        super().__init__(self.notice)


def _model_tool_batch(messages):
    return next((message.tool_calls for message in reversed(messages) if isinstance(message, AIMessage)), ())


def _context_limited(offset):
    return _json({'status': 'context_limited', 'next_offset': offset})


class LaboratoryReadBudget:
    """Size pages against the next request while retaining paired, already observed receipts."""

    def __init__(self, max_input_tokens, saved_results):
        self.limit = max_input_tokens
        self.system_message = None
        self.tools = []
        self.lock = asyncio.Lock()
        self.pages = {call_id: result['content'] for call_id, result in saved_results.items()
                      if result['tool'] == 'read_tool_result' and result['status'] == 'success'}

    def prepare(self, request):
        self.system_message = request.system_message
        self.tools = request.tools

    def _fit_pages(self, messages, reads, limit):
        # 并行工具返回后才知道其它回执的真实长度。优先保留短页，其余均分剩余空间。
        pages = [m for m in messages if isinstance(m, ToolMessage)
                 and m.tool_call_id in reads and m.tool_call_id in self.pages]
        used = model_input_tokens(messages, self.system_message, self.tools)
        if used <= limit:
            return {}
        remaining = limit - used + sum(map(model_message_tokens, pages))
        changes = {}
        for index, message in enumerate(sorted(pages, key=model_message_tokens)):
            identity = message.tool_call_id
            share = remaining // (len(pages) - index)
            cost = model_message_tokens(message)
            if cost > share:
                offset = reads[identity]['args'].get('offset', 0)
                content = _shrink_page(message, offset, share, self.limit)
                if not content:
                    return None
                changes[identity] = content
                cost = model_message_tokens(message.model_copy(update={'content': content}))
            remaining -= cost
        return changes if remaining >= 0 else None

    def _apply_pages(self, messages):
        return [m.model_copy(update={'content': self.pages[m.tool_call_id]})
                if isinstance(m, ToolMessage) and m.tool_call_id in self.pages else m for m in messages]

    async def next_messages(self, media, messages):
        if not self.pages:
            return messages
        # 后续步骤与接管均使用首次送达的版本，不能将未读后缀自动塞回上下文。
        messages = self._apply_pages(messages)
        start = next((index + 1 for index in range(len(messages) - 1, -1, -1)
                      if isinstance(messages[index], HumanMessage)), 0)
        active = messages[start:]
        reads = {call['id']: call for call in _model_tool_batch(active) if call['name'] == 'read_tool_result'}
        if not reads:
            return messages
        async with media.sessions.begin() as db:
            session = await media.require_active(db)
            turn = await user_turn(db, media.session_id, media.turn_id)
            state, _ = await load_reply(db, session, turn)
            layers = {key: BudgetLayer(**layer) for key, layer in state['layers'].items()}
            model = {} if self.limit is None else {'input': self.limit}
            review = check_budget(ExecutionBudget(layers, model), {'input': 0})
            changes = self._fit_pages(messages, reads, min(check.remaining for check in review.checks.values()))
            if changes is None or any(json.loads(self.pages.get(key, '{}')).get('status') == 'context_limited'
                                      for key in reads):
                raise LaboratoryContextLimit(active, reads.values())
            if not changes:
                return messages
            records = turn.payload[LAB_TOOL_RESULTS_KEY]
            if any(records[key].get('delivered_by') or records[key]['content'] != self.pages[key] for key in changes):
                raise HTTPException(409, 'LAB_REPLY_INCOMPLETE')
            _store_results(session, turn, {key: {**records[key], 'content': value} for key, value in changes.items()})
        self.pages.update(changes)
        return self._apply_pages(messages)


def _shrink_page(message, offset, share, limit):
    page = json.loads(message.content)
    indexed = 'results' in page
    items = page.get('results') if indexed else page.get('content')
    if not items:
        return None

    def encode(end):
        return _json({**page, 'results' if indexed else 'content': items[:end], 'next_offset': offset + end})

    return largest_tool_result_fragment(
        len(items) - 1, 0, encode, limit,
        fits_request=lambda text: model_message_tokens(message.model_copy(update={'content': text})) <= share,
    )


def _result_fragment(raw, offset, max_input_tokens):
    def encode(end):
        return _json({'status': 'available', 'content': raw[offset:end],
                      'next_offset': end if end < len(raw) else None})

    if offset >= len(raw):
        return encode(len(raw))
    end = min(len(raw), offset + tool_result_token_limit(max_input_tokens))
    return largest_tool_result_fragment(end, offset, encode, max_input_tokens) or _context_limited(offset)


async def _visible_records(db, media, payloads, file_id, call_id=None):
    """按页核对原调用与任务的归属。排队回执可能早于归档，文件关联须读正式输入输出。"""
    records = [(payload['turn_id'], key, record) for payload in payloads
               for key, record in reversed(list(payload.get(LAB_TOOL_RESULTS_KEY, {}).items()))
               if record['tool'] != 'read_tool_result' and (call_id is None or key == call_id)]
    tasks = {record['task_id'] for _, _, record in records if record.get('task_id')}
    owners = {}
    links = {}
    if tasks:
        rows = (await db.execute(select(*TARGET_COLUMNS, ExperimentMessage.payload).join_from(Task,
            ExperimentMessage, ExperimentMessage.task_id == Task.id,
        ).where(Task.id.in_(tasks), Task.target_type == 'experiment_session', Task.target_id == media.session_id,
                ExperimentMessage.session_id == media.session_id, ExperimentMessage.role == 'task'))).all()
        permissions = await task_reads(db, rows)
        owners = {row.id: row.payload for row in rows if permissions.get(row.id) == TaskRead.PRIVATE}
        links = {key: {data['source_file_id']} for key, data in owners.items() if data.get('source_file_id')}
        for relation in (TaskInput, TaskOutput):
            for task_id, linked in await db.execute(select(relation.task_id, relation.file_id).where(
                    relation.task_id.in_(owners))):
                links.setdefault(task_id, set()).add(linked)
    files = {record['file_id'] for _, _, record in records if record.get('file_id')}
    files.update(item for group in links.values() for item in group)
    visible = set(await resolve_assistant_media(db, None, list(files)))
    archives = {}
    for turn_id, key, record in records:
        if record['tool'] == 'inspect_artifact':
            source = record.get('file_id')
            if not source or source not in visible or (file_id and source != file_id):
                continue
            if source not in archives:
                current = await historical_artifacts(db, media.session_id, media.turn_id, selected_file=source)
                archives[source] = [[item.task_id, item.ordinal, item.modality] for item in current]
            if record.get('archive') not in archives[source]:
                continue
        task_id = record.get('task_id')
        if task_id:
            owner = owners.get(task_id, {})
            name = 'submit_analysis_task' if owner.get('modality') == 'analysis' else owner.get('tool')
            if owner.get('turn_id') != turn_id or owner.get('tool_call_id') != key or name != record['tool']:
                continue
        related = links.get(task_id, set())
        if record.get('file_id'):
            related = related | {record['file_id']}
        if (file_id is None or file_id in related) and related.issubset(visible):
            yield turn_id, key, record


async def _references(db, media, turn_id, file_id, offset, max_input_tokens):
    references = []
    skipped = 0

    def encode(items, more):
        return _json({'results': items, 'next_offset': offset + len(items) if more else None})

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
        async for origin, call_id, record in _visible_records(db, media, [row.payload for row in rows], file_id):
            if skipped < offset:
                skipped += 1
                continue
            reference = {'turn_id': origin, 'tool_call_id': call_id, 'tool': record['tool']}
            if file_id or record.get('file_id'):
                reference['file_id'] = file_id or record['file_id']
            if record.get('task_id'):
                reference['task_id'] = record['task_id']
            items = [*references, reference]
            # 末页的 null 可能比数值游标长，预留两者中较长的一种。
            candidate = max(encode(items, True), encode(items, False), key=len)
            if not tool_result_fits(candidate, max_input_tokens):
                return encode(references, True) if references else _context_limited(offset)
            references.append(reference)
        # 默认只列最近 16 轮，明确指定文件时才向前查找旧归档。
        if file_id is None or len(rows) < page_size:
            return encode(references, False)
        page = query.where(sequence < rows[-1][0])


async def _read_result(db, media, session, turn_id, result, view):
    task_id = result.get('task_id')
    if view == 'current':
        tasks = await TaskQueries(db).results([task_id]) if task_id else {}
        if task_id not in tasks:
            return None
        if result['tool'] == 'submit_analysis_task':
            return _json(tasks[task_id].model_dump(
                mode='json', include={'task_id', 'status', 'progress', 'stage', 'error', 'result', 'cancel_requested'},
            ))
        receipts = await media_task_receipts(db, tasks)
        return _json(receipts[task_id].model_dump(mode='json')) if task_id in receipts else None
    if result['tool'] == 'inspect_artifact':
        # 历史观察成为本轮依据，后续实发、接管与正文采用均复核原归档。
        execution = session.chat_execution
        outputs = {**execution.get('inspected_outputs', {}), result['file_id']: result['archive']}
        session.chat_execution = {**execution, 'inspected_outputs': outputs}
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


def _already_read(messages, pages, turn_id, tool_call_id, offset):
    """只复用仍在本轮模型上下文中的原始片段。实时任务查询每次重新取值。"""
    calls = {call['id'] for message in messages if isinstance(message, AIMessage)
             for call in message.tool_calls if call['name'] == 'read_tool_result'
             and call['args'].get('turn_id') == turn_id and call['args'].get('tool_call_id') == tool_call_id
             and call['args'].get('offset', 0) == offset and call['args'].get('view', 'original') == 'original'}
    for message in messages:
        if isinstance(message, ToolMessage) and message.tool_call_id in calls and message.status == 'success':
            result = json.loads(pages.get(message.tool_call_id, message.content))
            if result.get('status') == 'available':
                return _json({'status': 'already_read', 'next_offset': result['next_offset']})
    return None


def lab_result_reader(media, budget):
    """Offer bounded exact readback within the owning experiment session."""
    @tool
    async def read_tool_result(runtime: ToolRuntime, turn_id: str | None = None, tool_call_id: str | None = None,
                               file_id: str | None = None, offset: Annotated[int, Field(ge=0)] = 0,
                               view: Literal['original', 'current'] = 'original') -> str:
        """Read a tool result using its turn_id and tool_call_id, advancing next_offset for more text.

        Omit tool_call_id to page through references by index offset; optionally filter by turn or file.
        For a background task receipt, use view=current to check the task's latest status.
        """
        async with budget.lock:
            async with media.sessions.begin() as db:
                session = await media.require_active(db)
                target = lookup(dict(turn_id=turn_id, tool_call_id=tool_call_id, file_id=file_id, offset=offset, view=view))
                try:
                    await admit_turn_tool(db, session, media, value='inference', lookup=target)
                except ReadStalled:
                    return ToolMessage(content=_json({'status': 'no_progress'}), status='error',
                                       name='read_tool_result', tool_call_id=runtime.tool_call_id)
                if tool_call_id:
                    turn = await user_turn(db, media.session_id, turn_id) if turn_id else None
                    records = _visible_records(db, media, [turn.payload] if turn else [], file_id, tool_call_id)
                    match = await anext(records, None)
                    raw = await _read_result(db, media, session, turn_id, match[2], view) if match else None
                    if raw is None:
                        page = _json({'status': 'unavailable', 'reason': '此会话没有可读取的匹配结果。'})
                    else:
                        previous = None
                        if view == 'original':
                            previous = _already_read(runtime.state['messages'], budget.pages, turn_id, tool_call_id, offset)
                        page = previous or _result_fragment(raw, offset, budget.limit)
                else:
                    page = await _references(db, media, turn_id, file_id, offset, budget.limit)
            budget.pages[runtime.tool_call_id] = page
            return page

    return read_tool_result

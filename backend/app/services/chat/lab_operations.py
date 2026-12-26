"""实验室关联答复沿用首轮操作层。所有读写均在同一会话锁内完成。"""

from datetime import UTC, datetime
from hashlib import sha256
import json

from fastapi import HTTPException

from app.schemas.studio.lab_chat import LabChatCommand
from app.services.chat.admission import command_digest
from app.services.chat.lab_activity import account_activity
from app.services.chat.artifact_revisions import user_turn
from app.services.llm.execution_ledger import has_pending_dispatch
from app.services.studio.experiment_messages import LAB_PROGRESS_KEY


def original_command(row):
    """恢复受理时的关系，避免换领取者后另建操作或丢失防重依据。"""
    return LabChatCommand(request_id=row.payload['turn_id'], text=row.content,
                          file_ids=row.payload.get('file_ids', []),
                          operation_link=row.payload.get(LAB_PROGRESS_KEY, {}).get('operation_link'))


def _verify_source(source, progress, session):
    if source is None:
        raise HTTPException(409, 'CHAT_TURN_CHANGED')
    old = source.payload.get(LAB_PROGRESS_KEY) or {}
    scope = f"chat:{session.id}:{session.conversation_generation}:{source.payload['turn_id']}"
    if (old.get('format_version') != 1 or old.get('scope') != scope
            or any(old.get(key) != progress[key] for key in ('initiator', 'tenant_id', 'goal'))):
        raise HTTPException(409, 'CHAT_TURN_CHANGED')
    if (not old.get('operation_id') or not old.get('operation_root')
            or old.get('input') != command_digest(original_command(source))):
        raise HTTPException(409, 'CHAT_TURN_CHANGED')
    return old


def reply_input_digest(text, file_ids):
    """清空后仅保留同稿核实所需的指纹，不保留原输入及附件。"""
    return sha256(json.dumps([text, file_ids], ensure_ascii=False).encode()).hexdigest()


def link_reply(history, session, command, progress):
    """同稿承接仅限同一主体的原承诺。关联及独立重做均不能跳过待核外发。"""
    digest = reply_input_digest(command.text, command.file_ids)
    for state in (session.compaction or {}).get('retired', {}).values():
        if state.get('reply_input') == digest and has_pending_dispatch(state):
            raise HTTPException(409, 'LAB_DISPATCH_UNKNOWN')
    link = command.operation_link
    for row in history:
        if (row.role == 'user' and row.content == command.text
                and row.payload.get('file_ids', []) == command.file_ids
                and has_pending_dispatch(row.payload.get(LAB_PROGRESS_KEY))):
            raise HTTPException(409, 'LAB_DISPATCH_UNKNOWN')
    if not link:
        return
    turns = {row.payload.get('turn_id'): row for row in history if row.role == 'user'}
    source = turns.get(link.turn_id)
    old = _verify_source(source, progress, session)
    if source.content != command.text or source.payload.get('file_ids', []) != command.file_ids:
        raise HTTPException(409, 'CHAT_TURN_CHANGED')
    root_id = old['operation_root']
    root = _verify_source(turns.get(root_id), progress, session)
    if root['operation_root'] != root_id or root['operation_id'] != old['operation_id']:
        raise HTTPException(409, 'CHAT_TURN_CHANGED')
    for row in turns.values():
        state = row.payload.get(LAB_PROGRESS_KEY) or {}
        if state.get('operation_id') == old['operation_id'] and has_pending_dispatch(state):
            raise HTTPException(409, 'LAB_DISPATCH_UNKNOWN')
    progress['operation_link'] = link.model_dump()
    if link.intent == 'continue':
        if 'operation' not in root.get('layers', {}):
            raise HTTPException(409, 'CHAT_TURN_CHANGED')
        progress.update(operation_root=root_id, operation_id=root['operation_id'], limits=root['limits'])


async def load_reply(db, session, row):
    """核算本领取已活跃时段。旧领取没有可信起点时不估算停机空档。"""
    state, root = await _load_layers(db, session, row)
    execution = session.chat_execution or {}
    if (session.active_turn == row.payload['turn_id'] and execution.get('owner')
            and execution.get('active_since_ms') and session.chat_lease_until
            and session.chat_lease_until > datetime.now(UTC).replace(tzinfo=None)):
        state = account_activity(state, execution['active_since_ms'])
    return state, root


async def checkpoint_time(db, session):
    """心跳或释放时保留可证活动，领取中断只沿用最后一次已提交进展。"""
    execution = session.chat_execution or {}
    if not execution.get('owner') or not execution.get('active_since_ms'):
        return
    row = await user_turn(db, session.id, session.active_turn, refresh=True)
    state = row.payload.get(LAB_PROGRESS_KEY, {}) if row else {}
    if not state.get('operation_root') or not state.get('limits'):
        return
    try:
        state, root = await load_reply(db, session, row)
    except HTTPException:
        # 原关联损坏不能另建累计，也不能阻止该轮次收尾。
        return
    save_reply(row, root, state)


async def _load_layers(db, session, row):
    """只在裁决和结算期间组装两层，不把累计快照分发到关联轮次。"""
    state = row.payload[LAB_PROGRESS_KEY]
    root_id = state.get('operation_root')
    if not root_id:
        raise HTTPException(409, 'CHAT_TURN_CHANGED')
    if root_id == row.payload['turn_id']:
        if state.get('operation_link', {}).get('intent') == 'continue':
            raise HTTPException(409, 'CHAT_TURN_CHANGED')
        return state, row
    root = await user_turn(db, session.id, root_id, refresh=True)
    old = _verify_source(root, state, session)
    if (old['operation_root'] != root_id or old['operation_id'] != state['operation_id']
            or 'operation' not in old.get('layers', {}) or root.sequence >= row.sequence):
        raise HTTPException(409, 'CHAT_TURN_CHANGED')
    local = state.get('layers', {}).get('task')
    if not local:
        if state.get('calls') or state.get('requests'):
            raise HTTPException(409, 'CHAT_TURN_CHANGED')
        local = {'limits': state['limits']}
    if 'operation_active_ms' in old:
        state = {**state, 'operation_active_ms': old['operation_active_ms']}
    return {**state, 'layers': {'task': local, 'operation': old['layers']['operation']}}, root


def save_reply(row, root, state):
    """原轮次只更新操作累计，原调用回执、消息及载体消耗不变。"""
    if root is not row:
        old = root.payload[LAB_PROGRESS_KEY]
        layers = {**old['layers'], 'operation': state['layers']['operation']}
        if 'operation_active_ms' in state:
            state = dict(state)
            old = {**old, 'operation_active_ms': state.pop('operation_active_ms')}
        root.payload = {**root.payload, LAB_PROGRESS_KEY: {**old, 'layers': layers}}
        state = {**state, 'layers': {'task': state['layers']['task']}}
    row.payload = {**row.payload, LAB_PROGRESS_KEY: state}

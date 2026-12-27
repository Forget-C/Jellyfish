"""Project stored scene records onto the product's shared SSE contract."""
from app.schemas.canvas_assistant import CanvasAssistantExchange
from app.schemas.chat import ChatEvent
from app.schemas.interaction import ChatToolCall


def public_event(event):
    record = event.model_dump(mode='json')
    source = record['payload']
    canvas = isinstance(event.payload, CanvasAssistantExchange)
    progress = (source.get('progress') or {}) if canvas else {}
    detail = source if canvas else None
    kind = event.type
    if kind == 'conversation.reset':
        category, payload = 'conversation', source
    elif kind == 'message.updated':
        category = 'message'
        if canvas:
            text = progress.get('reply') or ''
            base = source['reply']
            payload = {'mode': 'append' if base else 'replace', 'text': text.removeprefix(base)}
        elif 'text_delta' in source:
            payload = {'mode': 'append', 'text': source['text_delta']}
        else:
            payload = {'mode': 'replace', 'text': source['text'] or ''}
    elif kind in ('tool.started', 'tool.paused', 'tool.completed', 'tool.failed'):
        category = 'tool'
        if isinstance(event.payload, ChatToolCall):
            payload = {'tool_call_id': source['id'], 'tool': source['name'], 'state': source['state']}
            payload.update({key: source[key] for key in ('started_at', 'active_since', 'duration_ms') if source.get(key) is not None})
            detail = None
        else:
            payload = {'tool_call_id': source['tool_call_id'], 'tool': source['tool'], 'state': kind.split('.')[1],
                       'model_id': source.get('model_id'), 'parameters': source.get('parameters') or {},
                       'error': source.get('error') if isinstance(source.get('error'), str) else None}
            if source.get('message'):
                payload['message'] = source['message']
    elif kind in ('turn.accepted', 'turn.completed', 'turn.failed', 'turn.stopped'):
        category = 'turn'
        error = source.get('error')
        message = source.get('user_message') or source.get('assistant_message')
        text = source.get('reply') if canvas else source.get('text')
        if message and kind == 'turn.completed':
            text = text or message.get('content')
        payload = {'text': text or '',
                   'error': source.get('error_code') or (error.get('message') if isinstance(error, dict) else error),
                   'reason': source.get('reason')}
        if message:
            payload['message'] = message
        if isinstance(error, dict):
            payload['error_code'] = error.get('code')
    elif kind.startswith('task.') or kind == 'artifact.created':
        category, payload = 'task', source
    else:
        category, payload, detail = 'scene', None, source
    return ChatEvent.model_validate({**record, 'category': category, 'payload': payload, 'detail': detail})

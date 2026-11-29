"""Shared projection of the public tool lifecycle."""
from app.schemas.interaction import ChatToolCall


TOOL_EVENTS = ('tool.started', 'tool.paused', 'tool.completed', 'tool.failed')


def advance_tool_call(previous: ChatToolCall | None, update: ChatToolCall, *, live: bool) -> ChatToolCall | None:
    """Fold one execution segment, matching its start before accepting terminal evidence."""
    if update.state == 'started':
        if not live or (previous and previous.state in ('completed', 'failed')):
            return None
        return update.model_copy(update={
            'started_at': previous.started_at if previous else update.started_at,
            'active_since': update.started_at,
            'duration_ms': previous.duration_ms if previous else None,
        })
    if not previous or previous.state != 'started' or previous.active_since != update.started_at:
        return None
    if update.state == 'paused' and not live:
        return None
    return previous.model_copy(update={
        'state': update.state,
        'active_since': None,
        'duration_ms': (previous.duration_ms or 0) + (update.duration_ms or 0),
    })


def close_unconfirmed_calls(calls: list[ChatToolCall]) -> list[ChatToolCall]:
    """Freeze an ended turn's unfinished calls until terminal evidence arrives."""
    return [call.model_copy(update={'state': 'unconfirmed', 'active_since': None})
            if call.state in ('started', 'paused') else call for call in calls]

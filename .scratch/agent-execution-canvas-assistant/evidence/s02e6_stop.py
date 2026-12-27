"""Use isolated browser progress as V1 input after browser shutdown."""
from contextlib import closing
import json
from pathlib import Path
import sqlite3
import sys

from pydantic import TypeAdapter

from app.agent_execution import CallRef
from app.core.contracts.model_provider import ProviderChatEvent, ProviderChatResult
from app.services.llm.execution_ledger import settle_request


def verify(database):
    with closing(sqlite3.connect(Path(database).resolve().as_uri() + '?mode=ro', uri=True)) as db:
        early, sent = db.execute('SELECT execution_progress FROM canvas_assistant_turns ORDER BY sequence')
    assert not json.loads(early[0]).get('calls')
    state = json.loads(sent[0])
    key, = state['calls']
    call = state['calls'][key]
    assert call['status'] == 'late' and state['requests'][key]['finish_reason'] == 'partial', call
    assert call['settled'] == {'requests': 1, 'input': 31}
    assert call['reserved']['output'] > 0
    ref = TypeAdapter(CallRef).validate_python(call['ref'])
    report = ProviderChatResult([ProviderChatEvent('completed', text='迟到', finish_reason='stop')],
                                {'prompt_tokens': 31, 'completion_tokens': 9})
    updated, _ = settle_request(state, ref, report, False)
    for layer in updated['layers'].values():
        assert layer['settled'] == {'requests': 1, 'input': 31, 'output': 9}
        assert not any(layer['reserved'].values())
    assert settle_request(updated, ref, report, False)[0] == updated


if __name__ == '__main__':
    verify(sys.argv[1])

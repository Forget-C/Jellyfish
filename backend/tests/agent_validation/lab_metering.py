"""X-03 对照同轮嵌套、普通备用、主动回读和主答逐次实收。"""

from contextlib import closing
from functools import partial
from hashlib import sha256
import json
import sqlite3

import pytest

from tests.agent_validation.controlled import provider
from tests.agent_validation.lab_compaction import payload, profile
from tests.agent_validation.lab_reply import _chat, _finished
from tests.agent_validation.lab_simplification import DRAFT, SOURCE
from tests.agent_validation.lab_tool_calls import read
from tests.simplification_baseline import workload


@pytest.mark.parametrize('restricted', [False, True])
def test_reconcile_each_dispatch_with_provider_and_replay(restricted):
    observations, usage = [], {}

    def record(answer, report):
        def respond(_request):
            observations.append(payload(database, session, 0)['_execution_progress'])
            if restricted and len(observations) == 2:
                with closing(sqlite3.connect(database)) as db:
                    db.execute("UPDATE experiment_messages SET payload=json_set(payload, "
                               "'$._execution_progress.layers.operation.limits.requests', 3) WHERE role='user'")
                    db.commit()
            usage.clear()
            usage.update(report)
            return answer
        return respond

    simplify = [{'id': 'short', 'type': 'function', 'function': {
        'name': 'simplify_script', 'arguments': json.dumps({'script_text': SOURCE}),
    }}]
    cases = iter([
        (record(simplify, {'prompt_tokens': 101, 'completion_tokens': 17}), 'tool_calls'),
        (record('[]', {'prompt_tokens': 23, 'completion_tokens': 0, 'cost_micros': 0}), 'stop'),
        (record(json.dumps(DRAFT), {'prompt_tokens': 47, 'completion_tokens': 21}), 'stop'),
        (record(read('verify', turn_id='0', tool_call_id='short'),
                {'prompt_tokens': 103, 'completion_tokens': 12}), 'tool_calls'),
        (record('天亮雨停。', {'prompt_tokens': 151}), 'stop'),
    ])
    with workload(cases, provider_handler=partial(provider, usage=usage)) as (client, database, receipts, _):
        profile(database, tool_calling=True)
        session, url = _chat(client)
        body = {'request_id': '0', 'text': '精简并核实返回的原稿：' + SOURCE}
        assert client.post(url + '/turns', json=body).status_code == 202
        events = _finished(client, url)
        assert events[-1]['type'] == ('turn.failed' if restricted else 'turn.completed'), events[-1]
        tools = [event['payload']['tool_call_id'] for event in events if event['type'] == 'tool.completed']
        assert tools == ([] if restricted else ['short', 'verify'])
        state = payload(database, session, 0)['_execution_progress']
        expected = (2, 1, 124, 17) if restricted else (5, 2, 425, 65)
        assert len(receipts) == len(observations) == len(state['requests']) == expected[0]
        if restricted:
            assert '额度' in events[-1]['payload']['error']
        else:
            assert list(state['requests'].values())[2]['reason'] == 'plain_fallback'
            assert '天亮雨停' in receipts[-1]['request']['messages'][-1]['content']
        for index, (identity, pending, receipt) in enumerate(zip(state['requests'], observations, receipts, strict=True)):
            _check_dispatch(index, identity, pending, receipt, state)
        print(session, [(r['input'], r['output']) for r in state['requests'].values()], state['active_ms'])
        assert set(state['layers']) == {'task', 'operation'}
        for layer in state['layers'].values():
            assert not any(layer['reserved'].values())
            settled = layer['settled']
            assert (settled['requests'], settled['tools'], settled['input'], settled['output']) == expected
            assert not settled.get('corrections')
        assert client.post(url + '/turns', json=body).status_code == 202
        assert _finished(client, url) == events
        history = client.get(url + '/snapshot').json()['data']['history']
        assert not history['active_turn']
        if not restricted:
            assert history['messages'][-1]['content'] == '天亮雨停。'
        assert payload(database, session, 0)['_execution_progress'] == state
        assert len(receipts) == expected[0]


def _check_dispatch(index, identity, pending, receipt, state):
    """用实收报文及原始用量核对发送前的预占与返回后的结算。"""
    sent = receipt['request']
    encoded = json.dumps(sent, ensure_ascii=False, separators=(',', ':')).encode()
    request = pending['requests'][identity]
    assert request['digest'] == sha256(encoded).hexdigest()
    assert request['operation'] == state['operation_id']
    held = pending['calls'][identity]['reserved']
    assert held == {'requests': 1, 'input': request['input'], 'output': sent['max_tokens']}
    for layer in pending['layers'].values():
        assert all(layer['reserved'][key] == value for key, value in held.items())
        assert layer['settled'].get('requests', 0) == index
    call = state['calls'][identity]
    report = receipt['response']['usage']
    assert call['settled'] == {'requests': 1, 'input': report['prompt_tokens'],
                               'output': report.get('completion_tokens', 15)}
    assert call['usage']['cost_micros'] == report.get('cost_micros')
    assert call['usage']['cached'] is None
    if 'completion_tokens' not in report:
        assert call['usage']['output'] is None
        assert call['usage']['estimated_output'] == 15
        assert call['usage']['source'] == 'utf8_bytes'

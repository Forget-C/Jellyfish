"""即时精简在同一轮次中逐次核实后续申请。"""

from contextlib import closing
from hashlib import sha256
import json
import sqlite3

import pytest

from tests.agent_validation.controlled import provider
from tests.agent_validation.lab_compaction import payload, profile
from tests.agent_validation.lab_reply import _chat, _finished
from tests.simplification_baseline import workload


SOURCE = '天色渐亮，雨终于停了。'
DRAFT = {'simplified_script_text': '天亮雨停。', 'simplification_summary': '保留转折。'}
BROKEN = json.dumps(DRAFT, ensure_ascii=False)[:-1]


@pytest.mark.parametrize('content,delivery,reason', [
    (BROKEN, 'stop', 'structure_correction'),
    ('[]', 'stop', 'plain_fallback'),
    ('', 503, 'technical_retry'),
])
def test_retry(content, delivery, reason):
    call = [{'id': 'willow', 'type': 'function', 'function': {
        'name': 'simplify_script', 'arguments': json.dumps({'script_text': SOURCE}),
    }}]
    observed = []

    def second(_request):
        observed.append(payload(database, session, 0)['_execution_progress'])
        return json.dumps(DRAFT)

    cases = iter([(call, 'tool_calls'), (content, delivery), (second, 'stop'), ('天亮雨停。', 'stop')])
    with workload(cases, provider_handler=provider) as (client, database, receipts, _):
        profile(database, tool_calling=True)
        session, url = _chat(client)
        body = {'request_id': '0', 'text': '现在精简原文：' + SOURCE}
        assert client.post(url + '/turns', json=body).status_code == 202
        events = _finished(client, url)
        state = payload(database, session, 0)['_execution_progress']
        print(reason, session, state['layers']['operation'])
        assert events[-1]['type'] == 'turn.completed'
        assert len(receipts) == 4
        _, inner, retry, final = [r['request'] for r in receipts]
        assert json.loads(final['messages'][-1]['content']) == DRAFT
        assert client.get(url + '/snapshot').json()['data']['history']['messages'][-1]['content'] == '天亮雨停。'
        assert SOURCE in str(inner['messages'])
        if reason == 'structure_correction':
            assert BROKEN in str(retry['messages'])
        elif reason == 'technical_retry':
            assert retry == inner
        else:
            assert 'response_format' in inner and 'response_format' not in retry
        original, repeated = list(state['requests'])[1:3]
        pending, = observed
        assert pending['calls'][repeated]['status'] == 'reserved'
        assert pending['calls'][repeated]['reserved'].get('corrections', 0) == int(reason == 'structure_correction')
        for request, record in zip((inner, retry), (original, repeated), strict=True):
            actual = json.dumps(request, ensure_ascii=False, separators=(',', ':')).encode()
            assert pending['requests'][record]['digest'] == sha256(actual).hexdigest()
            assert pending['requests'][record]['operation'] == state['operation_id']
        assert state['requests'][repeated]['retry_of'] == original
        assert state['requests'][repeated]['reason'] == reason
        if reason == 'structure_correction':
            assert state['requests'][original]['validation'] == 'invalid_json'
            assert state['calls'][repeated]['correction']['diagnosis_id'] == original
        if reason == 'plain_fallback':
            assert state['requests'][original]['validation'] == 'invalid_structure'
        if reason == 'technical_retry':
            assert state['requests'][original]['finish_reason'] == 'unavailable'
        assert client.post(url + '/turns', json=body).status_code == 202
        assert _finished(client, url) == events and len(receipts) == 4
        for layer in state['layers'].values():
            assert layer['settled']['requests'] == 4
            assert layer['settled']['tools'] == 1
            assert layer['settled'].get('corrections', 0) == int(reason == 'structure_correction')
        with closing(sqlite3.connect(database)) as db:
            assert db.execute('SELECT count(*) FROM tasks').fetchone() == (0,)


@pytest.mark.parametrize('change,delivery,expected', [
    ('requests', 'stop', 'stop'), ('corrections', 'stop', 'stop'), ('revoked', 'stop', 'stop'),
    ('unknown', 'unknown', 'unknown'), ('limited', 429, 'rate_limited'), ('bad', 400, 'failed'),
    ('refused', 'refusal', 'refusal'), ('partial', 'cut_body', 'partial'),
])
def test_no_reissue(change, delivery, expected):
    call = [{'id': 'willow', 'type': 'function', 'function': {
        'name': 'simplify_script', 'arguments': json.dumps({'script_text': SOURCE}),
    }}]

    def first(_request):
        with closing(sqlite3.connect(database)) as db:
            if change == 'revoked':
                db.execute("UPDATE providers SET status='disabled'")
            if change in ('requests', 'corrections'):
                path = '$._execution_progress.layers.operation.limits.' + change
                db.execute("UPDATE experiment_messages SET payload=json_set(payload, ?, ?) WHERE role='user'",
                           (path, 2 if change == 'requests' else 0))
            db.commit()
        return BROKEN

    cases = iter([(call, 'tool_calls'), (BROKEN if change == 'partial' else first, delivery),
                  (json.dumps(DRAFT), 'stop'), ('不应继续', 'stop')])
    with workload(cases, provider_handler=provider) as (client, database, receipts, _):
        profile(database, tool_calling=True)
        session, url = _chat(client)
        body = {'request_id': '0', 'text': '现在精简原文：' + SOURCE}
        assert client.post(url + '/turns', json=body).status_code == 202
        events = _finished(client, url)
        state = payload(database, session, 0)['_execution_progress']
        print(change, session, events[-1]['payload']['error'], state['layers']['operation'])
        assert events[-1]['type'] == 'turn.failed'
        if change in ('unknown', 'partial'):
            assert events[-1]['payload']['error'] == 'LAB_DISPATCH_UNKNOWN'
        if change in ('requests', 'corrections'):
            assert '额度' in events[-1]['payload']['error']
        assert not any(e['type'] == 'tool.completed' for e in events)
        _, original = list(state['requests'].values())
        assert original['finish_reason'] == expected
        if delivery == 'stop':
            assert original['validation'] == 'invalid_json'
        for layer in state['layers'].values():
            assert layer['settled']['requests'] == (1 if change == 'unknown' else 2)
            assert layer['reserved']['requests'] == int(change == 'unknown')
            assert layer['settled']['tools'] == 1
            assert not layer['settled'].get('corrections')
        assert client.post(url + '/turns', json=body).status_code == 202
        assert _finished(client, url) == events
        assert len(receipts) == 2


@pytest.mark.parametrize('change', ['normalization', 'semantic', 'still_broken', 'repair_unknown'])
def test_draft_diagnosis(change):
    call = [{'id': 'willow', 'type': 'function', 'function': {
        'name': 'simplify_script', 'arguments': json.dumps({'script_text': SOURCE}),
    }}]
    draft = json.dumps(DRAFT)
    first = {'normalization': '```json\n' + draft + '\n```',
             'semantic': '{"simplified_script_text":"雨停"}', 'still_broken': BROKEN, 'repair_unknown': BROKEN}
    cases = iter([(call, 'tool_calls'), (first[change], 'stop'),
                  (BROKEN if change == 'still_broken' else '天亮雨停。',
                   'unknown' if change == 'repair_unknown' else 'stop'), (draft, 'stop')])
    with workload(cases, provider_handler=provider) as (client, database, receipts, _):
        profile(database, tool_calling=True)
        session, url = _chat(client)
        body = {'request_id': '0', 'text': '现在精简原文：' + SOURCE}
        assert client.post(url + '/turns', json=body).status_code == 202
        events = _finished(client, url)
        state = payload(database, session, 0)['_execution_progress']
        requests = list(state['requests'].values())
        if change == 'repair_unknown':
            assert events[-1]['type'] == 'turn.failed'
            assert events[-1]['payload']['error'] == 'LAB_DISPATCH_UNKNOWN'
            assert requests[-1]['finish_reason'] == 'unknown'
            assert state['layers']['operation']['reserved']['corrections'] == 1
            assert client.post(url + '/turns', json=body).status_code == 202
            assert _finished(client, url) == events
        elif change == 'normalization':
            assert events[-1]['type'] == 'turn.completed'
            assert requests[1]['validation'] == 'lossless_normalization'
            assert json.loads(receipts[-1]['request']['messages'][-1]['content']) == DRAFT
        else:
            assert events[-1]['type'] == 'turn.failed'
            assert requests[-1]['validation'] == ('semantic_correction_denied' if change == 'semantic'
                                                   else 'structure_correction_denied')
        assert len(receipts) == len(requests) == (2 if change == 'semantic' else 3)
        assert state['layers']['operation']['settled'].get('corrections', 0) == int(change == 'still_broken')


@pytest.mark.parametrize('variant', ['declared', 'wrong_name', 'multiple', 'undeclared', 'invalid'])
def test_draft_tool_output(variant):
    """结构化返回只接受本次请求唯一声明的稿件类型，不能再调用业务工具。"""
    call = [{'id': 'sprout', 'type': 'function', 'function': {
        'name': 'simplify_script', 'arguments': json.dumps({'script_text': SOURCE}),
    }}]
    name = 'simplify_script' if variant == 'wrong_name' else 'ScriptSimplificationResult'
    answer = [{'id': 'draft', 'type': 'function', 'function': {
        'name': name, 'arguments': BROKEN if variant == 'invalid' else json.dumps(DRAFT),
    }}]
    if variant == 'multiple':
        answer.append({**answer[0], 'id': 'second'})
    cases = iter([(call, 'tool_calls'), (answer, 'tool_calls'), ('天亮雨停。', 'stop')])
    with workload(cases, provider_handler=provider) as (client, database, receipts, _):
        profile(database, tool_calling=True)
        if variant != 'undeclared':
            with closing(sqlite3.connect(database)) as db:
                db.execute("UPDATE models SET name='controlled-text'")
                db.commit()
        session, url = _chat(client)
        body = {'request_id': '0', 'text': '现在精简原文：' + SOURCE}
        assert client.post(url + '/turns', json=body).status_code == 202
        events = _finished(client, url)
        inner = receipts[1]['request']
        assert [tool['function']['name'] for tool in inner.get('tools', [])] == (
            [] if variant == 'undeclared' else ['ScriptSimplificationResult'])
        if variant == 'declared':
            assert events[-1]['type'] == 'turn.completed'
            assert json.loads(receipts[2]['request']['messages'][-1]['content']) == DRAFT
        else:
            assert events[-1]['type'] == 'turn.failed'
        assert client.post(url + '/turns', json=body).status_code == 202
        assert _finished(client, url) == events
        assert len(receipts) == (3 if variant == 'declared' else 2)
        layer = payload(database, session, 0)['_execution_progress']['layers']['operation']
        assert layer['settled']['tools'] == 1
        assert layer['settled']['requests'] == len(receipts)

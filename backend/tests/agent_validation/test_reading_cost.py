"""在同一组授权下对照阅读顺序、分段和关键所指返工。"""
import json
from threading import Barrier
from time import monotonic
from uuid import uuid4

import pytest

from tests.simplification_baseline import BACKEND, workload
from .controlled import CHAPTER, provider
from .test_admission import MODEL, execute


def read(client):
    return client.get(CHAPTER).raise_for_status().json()['data']


def submit(client, scope, previous=None):
    body = dict(request_id=str(uuid4()), scope=scope, basis_version=read(client)['basis_version'])
    if previous:
        body.update(followup=dict(intent='reanalyze_with_new_budget', task_id=previous.json()['data']['task_id']))
    return client.post(CHAPTER + '/analysis/tasks', json=body).raise_for_status()


@pytest.mark.parametrize('batch', [False, True])
def test_reading_capacity(batch):
    assert not (BACKEND / '.env').exists()
    lines = ['黑衣人离开。', '场记：林渡并非黑衣人。']
    people = [dict(unit=i, name=name, attributes=dict(kind='person'), reason=lines[i-1], excerpt=name)
              for i, name in enumerate(('黑衣人', '林渡'), 1)]
    replies = [dict(identities=people)]
    if batch:
        replies = [dict(identities=[row]) for row in people]
        replies.append(dict(groups=[dict(members=[i], primary=i, reason=lines[1]) for i in (1, 2)]))
    with workload(iter((json.dumps(r), 'stop') for r in replies), worker_env={'JELLYFISH_SOURCE_AGENT': '1'},
                  provider_handler=provider) as (client, _, receipts, launch):
        if batch:
            client.patch(MODEL, json=dict(capability_profile=dict(max_output_tokens=300))).raise_for_status()
        client.patch(CHAPTER, json=dict(raw_text='\n'.join(lines),
                     expected_basis_version=read(client)['basis_version'])).raise_for_status()
        worker = launch()
        start = monotonic()
        task = execute(client, worker, submit(client, 'identity_reading'))
        assert task['status'] == 'succeeded', task
        payloads = [json.loads(r['request']['messages'][-1]['content']) for r in receipts]
        assert [u['text'] for p in payloads for u in p.get('units', [])] == lines
        if batch:
            assert payloads[-1]['candidates'] == people
        saved = read(client)['understanding']['identity_reading']
        assert saved == task['result']['identity_reading'] and saved['complete']
        assert [p['name'] for p in saved['identities']] == ['黑衣人', '林渡']
        measure(receipts, [task], start, 3 if batch else 1)


def measure(receipts, tasks, start, expected, tools=0, rounds=0):
    """回环不报告 Token，按预算账本列估算，另列完全重复的消息和工具定义字节。"""
    elapsed = monotonic() - start
    operations = [task['result']['budget']['operation'] for task in tasks]
    assert len(receipts) == expected == sum(o['used']['requests'] for o in operations)
    assert all(not any(o['reserved'].values()) for o in operations)
    assert sum(o['used']['tools'] for o in operations) == tools
    assert sum(o['used']['corrections'] for o in operations) == rounds
    seen = set()
    repeated = 0
    for receipt in receipts:
        assert receipt['http'] == 200 and 'usage' not in receipt['response']
        request = receipt['request']
        for item in request['messages'] + request.get('tools', []):
            data = json.dumps(item, sort_keys=True, ensure_ascii=False).encode()
            if data in seen:
                repeated += len(data)
            seen.add(data)
    print('对照', round(elapsed, 3), repeated, [(o['used'], o['remaining']) for o in operations])


@pytest.mark.parametrize('parallel', [False, True])
def test_order_cost(parallel):
    from .test_identity_corrections import correction_sample

    raw, replies = correction_sample('limit')
    labels = dict(classifications=[dict(excerpt=raw, category='剧情正文')])
    answers = iter(replies)

    assert not (BACKEND / '.env').exists()
    barrier = Barrier(2, timeout=15)

    def respond(request):
        payload = json.loads(request['messages'][-1]['content'])
        if parallel and 'correction' not in payload:
            barrier.wait()
        if 'raw_text' in payload:
            assert payload['raw_text'] == raw
            return json.dumps(labels)
        if 'correction' not in payload:
            assert [u['text'] for u in payload['units']] == raw.splitlines()
        return next(answers)[0]

    with workload(iter([(respond, 'stop')] * 4), worker_env={'JELLYFISH_SOURCE_AGENT': '1'},
                  provider_handler=provider) as (client, _, receipts, launch):
        client.patch(CHAPTER, json=dict(raw_text=raw,
                     expected_basis_version=read(client)['basis_version'])).raise_for_status()
        worker = launch()
        start = monotonic()
        first = submit(client, 'classification')
        if parallel:
            second = submit(client, 'identity_reading', first)
        classification = execute(client, worker, first)
        if not parallel:
            assert len(receipts) == 1 and classification['result']['applied']
            second = submit(client, 'identity_reading', first)
        identity = execute(client, worker, second)
        chapter = read(client)
        assert classification['result']['applied'] and identity['result']['applied']
        assert chapter['source_classifications'][0]['excerpt'] == raw
        saved = chapter['understanding']['identity_reading']
        assert saved == identity['result']['identity_reading'] and saved['rounds_used'] == 2
        assert saved['end_reason'] == 'round_limit' and not saved['complete']
        assert len(saved['identities']) == 5
        measure(receipts, [classification, identity], start, 4, rounds=2)


@pytest.mark.parametrize('early', [False, True])
def test_rework_cost(early):
    from app.services.chapters.reference_use import reference_use

    assert not (BACKEND / '.env').exists()
    raw = '林渡看向周宁。周宁点头，他拿走手机。桌上有灯。'

    def quote(word):
        pos = raw.index(word)
        return dict(start=pos, end=pos + len(word), excerpt=word)

    people = [dict(quote(name), name=name, id=str(i), source='manual', mentioned_only=False)
              for i, name in enumerate(('林渡', '周宁'))]
    ref = dict(excerpt='他', occurrence=1, targets=['1'], role='主体', reason='紧承周宁点头',
               certainty='已确定', evidence=['周宁点头'])
    search = dict(type='function', id='read', function=dict(name='search_source',
                  arguments=json.dumps(dict(query='点头'))))
    replies = [([search], 'tool_calls'), (json.dumps(dict(references=[ref])), 'stop')]
    with workload(iter(replies), worker_env={'JELLYFISH_SOURCE_AGENT': '1'},
                  provider_handler=provider) as (client, _, receipts, launch):
        client.patch(CHAPTER, json=dict(raw_text=raw, source_identities=people,
                     expected_basis_version=read(client)['basis_version'])).raise_for_status()
        worker = launch()
        start = monotonic()
        before = read(client)
        assert not reference_use(before, quote('他'), '唯一主体').targets
        assert reference_use(before, quote('桌上有灯'), '独立原句').status == '可用'
        # 只在对照内预取第一个候选的姓名，不提交到业务。
        projections = [before['source_identities'][0]['name']] if early else []
        task = execute(client, worker, submit(client, 'references'))
        assert task['status'] == 'succeeded' and task['result']['applied'], task
        feedback = receipts[1]['request']['messages'][-1]
        assert feedback['role'] == 'tool' and '周宁点头' in feedback['content']
        after = read(client)
        assert after['understanding']['references'] == task['result']['references']
        targets = reference_use(after, quote('他'), '唯一主体').targets
        assert targets == ('1',)
        projections.extend(row['name'] for row in after['source_identities'] if row['id'] in targets)
        assert projections == (['林渡', '周宁'] if early else ['周宁'])
        assert not after['understanding'].get('events')
        measure(receipts, [task], start, 2, tools=1)

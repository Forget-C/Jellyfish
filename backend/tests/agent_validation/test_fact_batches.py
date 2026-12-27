"""T14、T18 的公开事实任务，按工具实收、任务回执与章节重读核对。"""
from contextlib import contextmanager
import json
from hashlib import sha256
from threading import Event
from uuid import uuid4

import pytest

from tests.simplification_baseline import stop, wait_for, workload
from .controlled import CHAPTER, provider
from .test_admission import execute


@contextmanager
def facts_task(raw, identities=None, *, prepare=None, interrupt=None, comparisons=None, passages=None, mysql=False, request_cap=None, defaults=False):
    # 空列表表示经公开编辑准备人工身份，不再追加自动身份。
    replies = [(json.dumps(dict(classifications=[dict(excerpt=text, category='剧情正文') for text in passages or [raw]])), 'stop')]
    if identities is None:
        identities = [dict(unit=1, name='阿旧', excerpt='阿旧', reason='直接出现', attributes=dict(kind='person'))]
    if identities:
        replies.append((json.dumps(dict(identities=identities, comparisons=comparisons or [])), 'stop'))
    options = {} if defaults else {}
    if request_cap is not None:
        options['tighten'] = json.dumps({'task': {'requests': request_cap}})
    with workload(iter(replies), worker_env=options,
                  provider_handler=provider, mysql=mysql) as (client, _, receipts, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        note = dict(id='manual', policy_version=2, excerpt='', text='阿旧是人名',
                    source_version=sha256(raw.encode()).hexdigest())
        client.patch(CHAPTER, json=dict(raw_text=raw, source_explanations=[] if prepare else [note],
                                        expected_basis_version=read()['basis_version'])).raise_for_status()
        if prepare:
            prepare(client, read())
        worker = launch()
        followup = {}

        def analyze(scope, *, cancel=False, denied=False, **options):
            nonlocal worker
            before = read()
            resume = interrupt and scope == 'story_facts'
            if resume:
                stop(worker)
            if cancel:
                release = Event()
                count = len(receipts)
                answer, delivery = replies[-1]

                def hold(_):
                    release.wait(30)
                    return answer

                replies[-1] = (hold, delivery)
            accepted = client.post(CHAPTER + '/analysis/tasks', json=dict(
                request_id=str(uuid4()), scope=scope, basis_version=before['basis_version'], **(followup | options)))
            if denied:
                assert accepted.status_code == 409 and "未核实" in accepted.text
                return None
            if resume:
                assert launch(interrupt=interrupt).wait(timeout=45) == 81
                assert read() == before
                worker = launch()
            if cancel:
                path = '/api/v1/film/tasks/' + accepted.raise_for_status().json()['data']['task_id']
                try:
                    wait_for(worker, lambda: len(receipts) > count)
                    client.post(path + '/cancel', json={}).raise_for_status()
                finally:
                    release.set()
                wait_for(worker, lambda: client.get(path + '/status').json()['data']['status'] == 'cancelled')
                task = client.get(path + '/result').raise_for_status().json()['data']
            else:
                task = execute(client, worker, accepted)
            followup['followup'] = dict(task_id=task['task_id'], intent='reanalyze_with_new_budget')
            return task

        assert analyze('classification')['status'] == 'succeeded'
        if identities:
            assert analyze('identity_reading')['status'] == 'succeeded'

        def event(word):
            return dict(start=raw.index(word), excerpt=word, action=word, nature='实际发生',
                        layer='现实', story_time='待定', audience='可见', participants=[])

        def batch(*rows):
            args = json.dumps(dict(body=json.dumps(dict(events=rows))))
            replies.append(([dict(type='function', id=str(uuid4()), function=dict(
                name='submit_facts', arguments=args))], 'tool_calls'))

        yield read, analyze, event, batch, replies, receipts


@pytest.mark.parametrize('delivery', ['partial', 'whole', 'reverse', 'split', 'incomplete_transfer', 'truncated'])
def test_fact_delivery(delivery):
    raw = '阿旧出场。灯亮。门开。'
    with facts_task(raw) as (read, analyze, event, batch, replies, receipts):
        light, door = event('灯亮'), dict(event('门开'), layer='梦境')
        if delivery == 'truncated':
            replies.append((json.dumps(dict(events=[light])), 'length'))
            assert analyze('story_facts')['status'] == 'failed'
            assert not read()['understanding'].get('events')
            return
        if delivery == 'incomplete_transfer':
            batch(light, door)
            replies.append((json.dumps(dict(events=[dict(
                event('出场'), transfer=dict(giver=0, item=1), outcome=dict(start=2, excerpt='出场'))])), 'stop'))
            result = analyze('story_facts')['result']
            assert result['goal'] == dict(complete=False, adopted_events=[[5, 7]])
            assert result['stages'][0]['verified']['events'][1]['action'] == '门开'
            assert result['stages'][0]['deferred_events'] == [[8, 10]]
            assert result['correction_stop']
            assert [row['action'] for row in read()['understanding']['events']] == ['灯亮']
            return
        if delivery != 'partial':
            body = dict(no_additions=[dict(start=0, excerpt='阿旧出场。', reason='无新增')])
            if delivery == 'whole':
                body['events'] = [light, door]
            else:
                first, last = (door, light) if delivery == 'reverse' else (light, door)
                batch(first)
                body['events'] = [last]
            replies.append((json.dumps(body), 'stop'))
            result = analyze('story_facts')['result']
            assert result['goal'] == dict(complete=True, adopted_events=[[5, 7], [8, 10]])
            assert [row['action'] for row in read()['understanding']['events']] == ['灯亮', '门开']
            return

        batch(light, door)
        replies.append(('{"events":[', 'length'))
        task = analyze('story_facts')
        assert task['status'] == 'succeeded', task
        result = task['result']
        assert result['goal'] == dict(complete=False, adopted_events=[[5, 7]])
        assert result['stages'][0]['candidates']['events'] == 2
        assert result['stages'][0]['deferred_events'] == [[8, 10]]
        assert result['stages'][0]['questions'][0]['start'] == 0
        assert [row['action'] for row in read()['understanding']['events']] == ['灯亮']
        assert receipts[-1]['request']['messages'][-1]['role'] == 'tool'

        # 末批被工具退回后，空确认不能让尚待核对的梦境写入。
        batch(door)
        batch(dict(event('出场'), transfer=dict(giver=0)))
        replies.append(('{}', 'stop'))
        retry = analyze('story_facts')['result']
        assert retry['goal'] == dict(complete=False, adopted_events=[])
        assert not retry['applied']
        assert [row['action'] for row in read()['understanding']['events']] == ['灯亮']


@pytest.mark.parametrize('delivery', ['whole', 'split', 'reverse', 'recover', 'takeover'])
def test_large_fact_delivery(delivery):
    actions = [f'{i:03}号灯亮起' for i in range(106)]
    raw = '阿旧出场。' + ''.join(word + '。' for word in actions)
    takeover = delivery == 'takeover'
    with facts_task(raw, defaults=takeover, interrupt='call-2' if takeover else None) as (
            read, analyze, event, batch, replies, receipts):
        rows = list(map(event, actions))
        empty = [dict(start=0, excerpt='阿旧出场。', reason='无新增')]
        spans = [[5 + 8*i, 12 + 8*i] for i in range(106)]
        notes = read()['source_explanations']
        assert notes[0]['text'] == '阿旧是人名'
        remaining = rows[::-1]
        expected = spans
        if delivery == 'recover':
            batch(*rows[:52])
            replies.append((json.dumps(dict(events=rows[52:]))[:-1], 'length'))
            partial = analyze('story_facts')['result']
            assert partial['goal'] == dict(complete=False, adopted_events=spans[:52])
            feedback = receipts[-1]['request']['messages'][-1]
            assert feedback['role'] == 'tool'
            assert json.loads(feedback['content'])['candidates']['events'] == 52
            verified = partial['stages'][0]['verified']['events']
            assert [e['action'] for e in verified] == actions[:52]
            assert [e['action'] for e in read()['understanding']['events']] == actions[:52]
            expected = spans[52:]
        elif delivery == 'split' or takeover:
            batch(*rows[:52])
            remaining = rows[51:]
        elif delivery == 'reverse':
            batch(*rows[52:])
            remaining = rows[:53]
        replies.append((json.dumps(dict(events=remaining, no_additions=empty)), 'stop'))
        result = analyze('story_facts')['result']
        assert result['goal'] == dict(complete=True, adopted_events=expected)
        if takeover:
            assert len(receipts) == 4
            for layer in ('task', 'operation'):
                used = result['budget'][layer]['used']
                assert (used['requests'], used['tools']) == (2, 1)
            print('takeover', len(receipts), used)
        if delivery in ('split', 'reverse') or takeover:
            feedback = receipts[-1]['request']['messages'][-1]
            assert feedback['role'] == 'tool'
            assert json.loads(feedback['content'])['candidates']['events'] == (54 if delivery == 'reverse' else 52)
        saved = read()
        assert saved['source_explanations'] == notes
        assert [e['action'] for e in saved['understanding']['events']] == actions
        if delivery == 'recover':
            batch(*rows[:52])
            replies.append(('{"events":[', 'length'))
            replay = analyze('story_facts')['result']
            assert replay['goal'] == dict(complete=False, adopted_events=[])
            assert read()['understanding'] == saved['understanding']
            replies.append((json.dumps(dict(events=rows)), 'length'))
            assert analyze('story_facts')['status'] == 'failed'
            assert read()['understanding'] == saved['understanding']


def test_rejected_transfer_cannot_be_erased_by_a_plain_action():
    with facts_task('阿旧递出书。灯亮。') as (read, analyze, event, batch, replies, receipts):
        batch(event('灯亮'))
        batch(dict(event('递出书'), transfer=dict(giver=0)))
        replies.append((json.dumps(dict(events=[event('递出书')])), 'stop'))
        task = analyze('story_facts')
        assert task['status'] == 'succeeded', task
        issue = json.loads(receipts[-1]['request']['messages'][-1]['content'])['issue']
        result = task['result']
        assert not result['goal']['complete']
        assert result['stages'][0]['questions'] == [dict(start=2, excerpt='递出书', need='核对退回的交接结果')]
        assert result['correction_stop'] == issue
        assert [row['action'] for row in read()['understanding']['events']] == ['递出书', '灯亮']


def test_rejected_ownership_cannot_be_relabelled_as_custody():
    from app.services.chapters.story_analysis import FactBatches
    from .test_chapter_relations import chapter, LINK

    batches = FactBatches(chapter())
    with pytest.raises(ValueError):
        batches.submit(json.dumps(dict(relations=[dict(LINK, source='unresolved')])))
    result = batches.submit(json.dumps(dict(relations=[dict(LINK, code='keeps')])))
    assert not result.stages[0]['complete']
    assert result.stages[0]['questions'] == [dict(start=0, excerpt='林渡拥有铜表。', need='核对退回的拥有关系')]
    repaired = batches.submit(json.dumps(dict(relations=[LINK])))
    assert not repaired.stages[0]['questions']
    assert repaired.stages[0]['pending_review'] == [1]


def test_same_sentence_other_item_does_not_resolve_failed_ownership():
    from app.services.chapters.story_analysis import FactBatches
    from .test_chapter_relations import chapter, LINK

    text = '林渡拥有铜表，另有一支笔。'
    basis = chapter(text)
    basis.identities.append(dict(id='pen', name='笔', start=text.index('笔'), end=text.index('笔') + 1,
                                 excerpt='笔', attributes=dict(kind='object')))
    batches = FactBatches(basis)
    failed = dict(LINK, excerpt=text, source='unresolved')
    with pytest.raises(ValueError):
        batches.submit(json.dumps(dict(relations=[failed])))
    result = batches.submit(json.dumps(dict(relations=[dict(LINK, excerpt=text, target='pen')])))
    assert result.stages[0]['questions'] == [dict(start=0, excerpt=text, need='核对退回的拥有关系')]

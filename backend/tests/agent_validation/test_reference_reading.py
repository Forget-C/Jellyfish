"""同句代词与省略动作的独立指向。"""
import json
from hashlib import sha256
from uuid import uuid4

import pytest

from tests.simplification_baseline import BACKEND, workload
from .controlled import CHAPTER, provider
from .test_admission import execute


@pytest.mark.parametrize('automatic', [False, True])
def test_read_references(automatic):
    assert not (BACKEND / '.env').exists()
    names = ['林渡', '周宁']
    raw = '林渡看向周宁。\n他看着他，扶住桌子。'
    roster = [dict(name=name, excerpt=name, unit=1, reason='人物', attributes=dict(kind='person')) for name in names]
    manual = [dict(name=name, excerpt=name, id=str(i), source='manual', mentioned_only=False,
                   start=raw.index(name), end=raw.index(name)+2) for i, name in enumerate(names)]
    call = dict(type='function', id='read', function=dict(name='search_source', arguments=json.dumps(dict(query='周宁'))))
    replies = [(json.dumps(dict(identities=roster)), 'stop')] if automatic else []
    replies.append(([call], 'tool_calls'))
    with workload(iter(replies), worker_env={},
                  provider_handler=provider) as (client, _, receipts, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=raw, source_identities=[] if automatic else manual,
                     expected_basis_version=read()['basis_version'])).raise_for_status()
        worker = launch()
        follow = {}

        def submit(scope):
            accepted = client.post(CHAPTER + '/analysis/tasks', json=dict(
                request_id=str(uuid4()), scope=scope, basis_version=read()['basis_version'], **follow))
            assert accepted.is_success, accepted.text
            task = execute(client, worker, accepted)
            assert task['status'] == 'succeeded' and task['result']['applied'], task
            follow['followup'] = dict(intent='reanalyze_with_new_budget', task_id=task['task_id'])
            return task['result']

        identities = submit('identity_reading')['identity_reading']['identities'] if automatic else manual
        ids = [row['id'] for row in identities]
        refs = [dict(excerpt=quote, occurrence=num, targets=[ids[index]], role=role, reason='承接前句',
                     certainty='已确定', evidence=['林渡看向周宁'])
                for quote, num, role, index in [('他', 1, '主体', 0), ('他', 2, '客体', 1), ('扶住桌子', 1, '省略主语', 0)]]
        replies.append((json.dumps(dict(references=refs)), 'stop'))
        result = submit('references')
        payload = json.loads(receipts[-2]['request']['messages'][-1]['content'])
        assert [item['id'] for item in payload['identities']] == ids
        assert 'events' not in payload and 'raw_text' not in payload
        assert '周宁' in receipts[-1]['request']['messages'][-1]['content']
        saved = read()
        assert saved['raw_text'] == raw and not saved['source_explanations']
        assert not saved['understanding'].get('events')
        rows = saved['understanding']['references']
        assert rows == result['references']
        assert [(r['start'], r['targets'], r['certainty']) for r in rows] == [
            (8, [ids[0]], '已确定'), (11, [ids[1]], '已确定'), (13, [ids[0]], '已确定')]

        client.patch(CHAPTER, json=dict(source_classifications=[], expected_basis_version=saved['basis_version'])).raise_for_status()
        assert read()['understanding']['references'] == rows
        for order in ([1, 0, 0], [0, 1, 1]):
            note = dict(id='context', source_version=sha256(raw.encode()).hexdigest(), policy_version=2,
                        text='{}看着{}，{}扶住桌子。'.format(*(names[i] for i in order)))
            client.patch(CHAPTER, json=dict(source_explanations=[note],
                         expected_basis_version=read()['basis_version'])).raise_for_status()
            changed = [dict(ref, targets=[ids[i]], explanation_ids=['context']) for ref, i in zip(refs, order)]
            replies.append((json.dumps(dict(references=changed)), 'stop'))
            result = submit('references')
            data = json.loads(receipts[-1]['request']['messages'][-1]['content'])
            assert data['explanations'][0]['text'] == note['text']
            assert [row['targets'][0] for row in result['references']] == [ids[i] for i in order]
            assert read()['understanding']['references'] == result['references']
            assert len(read()['source_explanations']) == 1


def test_origin_is_independent_of_certainty_and_manual_decisions_survive():
    assert not (BACKEND / '.env').exists()
    raw = '林渡说他就是林渡。他看着他，扶住桌子。'
    protected = dict(start=3, end=4, excerpt='他', reason='作者核对')
    person = dict(name='林渡', excerpt='林渡', id='a', source='manual', mentioned_only=False,
                  start=0, end=2, references=[protected])
    ref = dict(excerpt='他', occurrence=1, targets=['a'], role='主体', reason='前文明示',
               certainty='已确定', origin='原文明示', evidence=['林渡说他就是林渡'])
    refs = [ref, dict(ref, occurrence=2), dict(ref, occurrence=3, origin='模型推断', certainty='有倾向'),
            dict(ref, excerpt='扶住桌子', role='省略主语', evidence=[], origin='模型推断')]
    replies = [(json.dumps(dict(references=refs)), 'stop')]
    with workload(iter(replies), worker_env={},
                  provider_handler=provider) as (client, _, receipts, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=raw, source_identities=[person],
                     expected_basis_version=read()['basis_version'])).raise_for_status()
        accepted = client.post(CHAPTER + '/analysis/tasks', json=dict(
            request_id=str(uuid4()), scope='references', basis_version=read()['basis_version']))
        task = execute(client, launch(), accepted)
        assert task['status'] == 'succeeded' and task['result']['applied'], task
        payload = json.loads(receipts[0]['request']['messages'][-1]['content'])
        assert payload['identities'][0]['references'] == [protected]
        saved = read()
        assert saved['source_identities'][0]['references'] == [protected]
        assert [(r['origin'], r['certainty']) for r in saved['understanding']['references']] == [
            ('原文明示', '已确定'), ('模型推断', '有倾向'), ('模型推断', '有倾向')]


def test_scoped_reference_uses_only_authorized_participants():
    from .handover import passage

    assert not (BACKEND / '.env').exists()
    first, second, unrelated = '林渡坐下。', '他喝茶。', '别处有人看书。'
    raw = '\n'.join((first, second, unrelated))
    person = dict(name='林渡', excerpt='林渡', id='a', source='manual', mentioned_only=False, start=0, end=2)
    participant = dict(name='林渡', role='就座者')
    prior = dict(classifications=[passage(first, '坐下', participants=[participant]),
                                  passage(second, '喝茶'), passage(unrelated, '看书')])
    ref = dict(excerpt='他', targets=['a'], role='主体', reason='承接前句', certainty='已确定', evidence=[first])
    replies = [(json.dumps(prior), 'stop'), (json.dumps(dict(references=[ref])), 'stop')]
    with workload(iter(replies), worker_env={},
                  provider_handler=provider) as (client, _, receipts, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=raw, source_identities=[person],
                     expected_basis_version=read()['basis_version'])).raise_for_status()
        worker = launch()
        task = execute(client, worker, client.post(CHAPTER + '/analysis/tasks', json=dict(request_id=str(uuid4()))))
        assert task['status'] == 'succeeded', task
        events = read()['understanding']['events']
        task = execute(client, worker, client.post(CHAPTER + '/analysis/tasks', json=dict(
            request_id=str(uuid4()), scope='references', basis_version=read()['basis_version'],
            spans=[dict(start=0, end=raw.index(unrelated))],
            followup=dict(intent='reanalyze_with_new_budget', task_id=task['task_id']))))
        assert task['status'] == 'succeeded' and task['result']['applied'], task
        data = json.loads(receipts[-1]['request']['messages'][-1]['content'])
        assert data['participants'] == [dict(excerpt=first, start=0, end=len(first), **participant)]
        assert unrelated not in json.dumps(data, ensure_ascii=False) and 'events' not in data
        assert read()['understanding']['events'] == events


def test_group_cannot_target_a_known_person_but_independent_action_survives():
    assert not (BACKEND / '.env').exists()
    raw = '林渡独自守门。那一队进来，他开门。'
    person = dict(name='林渡', excerpt='林渡', id='a', source='manual', mentioned_only=False,
                  start=0, end=2, attributes=dict(kind='person'))
    action = dict(excerpt='他', targets=['a'], role='主体', reason='守门者', certainty='已确定',
                  evidence=['林渡独自守门'])
    refs = [dict(action, excerpt='那一队', scope='群体本身'), action]
    replies = [(json.dumps(dict(references=refs)), 'stop')]
    with workload(iter(replies), worker_env={},
                  provider_handler=provider) as (client, _, receipts, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=raw, source_identities=[person],
                     expected_basis_version=read()['basis_version'])).raise_for_status()
        accepted = client.post(CHAPTER + '/analysis/tasks', json=dict(
            request_id=str(uuid4()), scope='references', basis_version=read()['basis_version']))
        task = execute(client, launch(), accepted)
        assert task['status'] == 'succeeded' and task['result']['applied'], task
        payload = json.loads(receipts[0]['request']['messages'][-1]['content'])
        assert payload['identities'][0]['attributes']['kind'] == 'person'
        assert [row['excerpt'] for row in read()['understanding']['references']] == ['他']
        assert task['result']['reference_progress']['issues'][0]['excerpt'] == '那一队'


def test_counterevidence_does_not_replace_manual_target_or_exclusion():
    from app.services.chapters.reference_use import reference_use

    assert not (BACKEND / '.env').exists()
    raw = '林渡进门，周宁扶住林先生。另一位站着。林渡签字。'
    direct = dict(start=raw.index('林先生'), end=raw.index('林先生') + 3, excerpt='林先生',
                  targets=['lin'], excluded=['zhou'], reason='作者已核对')
    people = [dict(id=key, name=name, excerpt=name, start=raw.index(name), end=raw.index(name) + 2,
                   source='manual', mentioned_only=False) for key, name in [('lin', '林渡'), ('zhou', '周宁')]]
    people[0]['references'] = [direct]
    mention = dict(unit=1, excerpt='林先生', kind='称谓',
                   candidates=[dict(target='lin', reason='同姓', uncertainty='另一位也在场',
                                    evidence=dict(unit=1, excerpt='林渡进门'))],
                   question=dict(kind='新反证', impact='被扶者未明', suggestion='核对两人',
                                 counterevidence=[dict(unit=1, excerpt='另一位站着')]))
    ref = dict(excerpt='林先生', targets=['zhou'], role='客体', reason='候选冲突',
               certainty='已确定', evidence=['周宁扶住林先生'])
    independent = dict(ref, excerpt='林渡签字', role='主体', targets=['lin'], evidence=['林渡进门'], reason='署名')
    reply = dict(mentions=[mention], references=[ref, independent])
    with workload(iter([(json.dumps(reply), 'stop')]), worker_env={},
                  provider_handler=provider) as (client, _, receipts, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=raw, source_identities=people,
                     expected_basis_version=read()['basis_version'])).raise_for_status()
        task = execute(client, launch(), client.post(CHAPTER + '/analysis/tasks', json=dict(
            request_id=str(uuid4()), scope='references', basis_version=read()['basis_version'])))
        assert task['status'] == 'succeeded' and task['result']['applied'], task
        assert len(receipts) == 1
        assert json.loads(receipts[0]['request']['messages'][-1]['content'])['identities'][0]['references'] == [direct]
        saved = read()
        assert saved['source_identities'][0]['references'] == [direct]
        linked, = saved['understanding']['references']
        assert reference_use(saved, linked, '身份').targets == ('lin',)
        assert reference_use(saved, direct, '身份').status == '依赖未决'


def test_competing_roles_need_disambiguating_evidence():
    raw = '青年林渡进门，老年林渡招手。林宁也在厅内。\n他看着他，扶住桌子。他们两人出门。'
    people = [dict(unit=1, excerpt=name, name=name, reason='在场', attributes=dict(kind='person'))
              for name in ('林渡', '林宁')]
    people[0].update(excerpt='青年林渡进门', roles=[
        dict(unit=1, name=stage, excerpt=stage+'林渡', reason='同时在场', scope='厅内') for stage in ('青年', '老年')])
    replies = [(json.dumps(dict(identities=people)), 'stop')]
    with workload(iter(replies), worker_env={},
                  provider_handler=provider) as (client, _, receipts, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        worker = launch()
        follow = {}

        def submit(scope):
            task = execute(client, worker, client.post(CHAPTER+'/analysis/tasks', json=dict(
                request_id=str(uuid4()), scope=scope, basis_version=read()['basis_version'], **follow)))
            assert task['status'] == 'succeeded' and task['result']['applied'], task
            follow['followup'] = dict(intent='reanalyze_with_new_budget', task_id=task['task_id'])
            return read()['understanding']

        client.patch(CHAPTER, json=dict(raw_text=raw, expected_basis_version=read()['basis_version'])).raise_for_status()
        roster = submit('identity_reading')['identity_reading']
        first, second = [row['id'] for row in roster['identities']]
        refs = [dict(excerpt=quote, occurrence=num, targets=targets, role=role, reason='承接前句',
                     certainty='已确定', evidence=[raw.splitlines()[0]])
                for quote, num, role, targets in [('他', 1, '主体', [first]), ('他', 2, '宾语', [second]),
                                                  ('扶住桌子', 1, '动作主体', [first]), ('他们两人', 1, '指代', [first, second])]]
        replies.append((json.dumps(dict(references=refs)), 'stop'))
        pending = submit('references')['references']
        assert [r['certainty'] for r in pending] == ['有倾向'] * 4
        assert [r['targets'] for r in pending] == [r['targets'] for r in refs]
        note = dict(id='context', source_version=sha256(raw.encode()).hexdigest(), policy_version=2,
                    text='青年林渡看着林宁，青年林渡扶住桌子，青年林渡和林宁出门。')
        client.patch(CHAPTER, json=dict(source_explanations=[note],
                     expected_basis_version=read()['basis_version'])).raise_for_status()
        replies.append((json.dumps(dict(references=[dict(r, explanation_ids=['context']) for r in refs])), 'stop'))
        after_note = read()['understanding']['identity_reading']
        assert after_note == dict(roster, complete=False)
        clarified = submit('references')
        assert json.loads(receipts[-1]['request']['messages'][-1]['content'])['explanations'][0]['text'] == note['text']
        assert [r['certainty'] for r in clarified['references']] == ['已确定'] * 4
        assert [r['targets'] for r in clarified['references']] == [r['targets'] for r in refs]
        assert clarified['identity_reading'] == after_note


def test_draft_references_use_manual_identity_without_reopening_identity_reading():
    raw = '林渡进门。他落座。'
    person = dict(id='lin', name='林渡', excerpt='林渡', start=0, end=2, source='manual', mentioned_only=False)
    ref = dict(excerpt='他', occurrence=1, targets=['lin'], role='主体', reason='承接前句',
               certainty='已确定', evidence=['林渡进门'])
    endpoint = CHAPTER.removesuffix('/chapter') + '/drafts/analysis/tasks'
    draft = dict(request_id=str(uuid4()), project_id='project', draft_id=str(uuid4()),
                 raw_text=raw, scope='references', source_identities=[person])
    replies = [(json.dumps(dict(references=[ref])), 'stop')]
    with workload(iter(replies), provider_handler=provider) as (client, _, calls, launch):
        before = client.get(CHAPTER).raise_for_status().json()['data']
        task = execute(client, launch(), client.post(endpoint, json=draft))
        assert task['status'] == 'succeeded', task.get('error')
        receipt, = calls
        payload = json.loads(receipt['request']['messages'][-1]['content'])
        assert [row['id'] for row in payload['identities']] == ['lin']
        assert payload['units'] == [dict(unit=1, text=raw)]
        assert {tool['function']['name'] for tool in receipt['request']['tools']} == {
            'search_source', 'submit_references'
        }
        row, = task['result']['references']
        assert (row['start'], row['targets']) == (5, ['lin'])
        assert client.get(CHAPTER).raise_for_status().json()['data'] == before

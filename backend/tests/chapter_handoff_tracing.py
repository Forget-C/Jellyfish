"""独立验收章节专项交接，实际采用以公开结果和回环实收为准。"""
import json
from uuid import uuid4

from tests.agent_validation.controlled import CHAPTER, provider
from tests.agent_validation.test_admission import execute
from tests.chapter_scope_tracing import received
from tests.output_tracing import attributes, receiver  # pylint: disable=unused-import
from tests.simplification_baseline import BACKEND, workload


def test_reading_handoff(receiver):
    assert not (BACKEND / '.env').exists()
    endpoint, batches = receiver
    lines = ['少年林渡看向周宁。', '他看着他，扶住桌子。']
    raw = '\n'.join([*lines, '附页'])
    roster = [dict(unit=1, name=name, excerpt=name, reason='具名', attributes=dict(kind='person'))
              for name in ('林渡', '周宁')]
    roster[0]['roles'] = [dict(unit=1, name='少年林渡', excerpt='少年林渡', scope='童年', reason='少年')]
    replies = []
    jobs = {}
    with workload(iter(replies), endpoint, endpoint, provider_handler=provider) as (client, _, calls, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=raw, expected_basis_version=read()['basis_version'])).raise_for_status()
        worker = launch()
        follow = {}

        def submit(scope, **answer):
            replies.append((json.dumps(answer), 'stop'))
            accepted = client.post(CHAPTER + '/analysis/tasks', json=dict(
                request_id=str(uuid4()), scope=scope, basis_version=read()['basis_version'], **follow))
            task = execute(client, worker, accepted)
            assert task['status'] == 'succeeded' and task['result']['applied'], task.get('error')
            jobs[task['task_id']] = scope
            follow['followup'] = dict(intent='reanalyze_with_new_budget', task_id=task['task_id'])
            assert len(calls) == len(jobs)
            return task['result'], json.loads(calls[-1]['request']['messages'][-1]['content'])

        labels = [dict(excerpt=line, category='剧情正文') for line in lines]
        _, initial = submit('classification', classifications=[*labels, dict(excerpt='附页', category='文档信息')])
        assert initial['raw_text'] == raw
        page = dict(id='page', category='文档信息', start=raw.index('附页'), end=len(raw), excerpt='附页')
        client.patch(CHAPTER, json=dict(source_classifications=[page],
                     expected_basis_version=read()['basis_version'])).raise_for_status()
        result, reading = submit('identity_reading', identities=roster)
        assert [u['text'] for u in reading['units']] == lines
        people = result['identity_reading']['identities']
        ids = [p['id'] for p in people]
        refs = [dict(excerpt='他', occurrence=i+1, targets=[key], role=role, reason='承接前句',
                     certainty='已确定', evidence=[lines[0]])
                for i, (key, role) in enumerate(zip(ids, ['主体', '客体']))]
        result, payload = submit('references', references=refs)
        assert [p['id'] for p in payload['identities']] == ids
        assert payload['identities'][0]['roles'] == people[0]['roles']
        assert payload['units'] == reading['units']
        assert result['references'] == read()['understanding']['references']
        assert [(r['start'], r['targets']) for r in result['references']] == [
            (raw.index('他'), ids[:1]), (raw.rindex('他'), ids[1:])]

    spans = received(batches)
    tasks = {s.trace_id: attributes([s], s.name) for s in spans if s.name == 'task.execute'}
    assert {t['task.id']: t['chapter.scope'] for t in tasks.values()} == jobs
    assert {s.trace_id for s in spans if s.name == 'model.invoke'} == set(tasks)
    for span in spans:
        if span.name == 'model.invoke' and tasks[span.trace_id]['chapter.scope'] != 'classification':
            assert '附页' not in str(attributes([span], span.name))


def test_reference_selection(receiver):
    assert not (BACKEND / '.env').exists()
    endpoint, batches = receiver
    raw = '林渡看向周宁。他看着他，扶住桌子。'
    protected = dict(start=7, end=8, excerpt='他', reason='作者确认')
    people = [dict(name=name, excerpt=name, id=str(i), source='manual', mentioned_only=False,
                   start=raw.index(name), end=raw.index(name)+2) for i, name in enumerate(('林渡', '周宁'))]
    people[0]['references'] = [protected]
    known = dict(excerpt='他', occurrence=2, targets=['1'], role='客体', reason='承接前句',
                 certainty='已确定', evidence=['林渡看向周宁'])
    pending = dict(known, excerpt='扶住桌子', occurrence=1, targets=['0', '1'], role='省略主语', certainty='多候选')
    replies = [(json.dumps(dict(references=[known, pending])), 'stop')] * 2
    with workload(iter(replies), endpoint, endpoint, provider_handler=provider) as (client, _, calls, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=raw, source_identities=people,
                     expected_basis_version=read()['basis_version'])).raise_for_status()
        worker = launch()
        follow = {}
        expected = {}
        for reused in (0, 1):
            task = execute(client, worker, client.post(CHAPTER + '/analysis/tasks', json=dict(
                request_id=str(uuid4()), scope='references', basis_version=read()['basis_version'], **follow)))
            assert task['status'] == 'succeeded' and task['result']['applied']
            expected[task['task_id']] = reused
            follow['followup'] = dict(intent='reanalyze_with_new_budget', task_id=task['task_id'])
            saved = read()
            assert saved['source_identities'][0]['references'] == [protected]
            assert [r['certainty'] for r in saved['understanding']['references']] == ['已确定', '多候选']
        first, second = [json.loads(c['request']['messages'][-1]['content']) for c in calls]
        assert not first['references']
        assert second['identities'][0]['references'] == [protected]
        assert [(r['start'], r['targets']) for r in second['references']] == [(raw.rindex('他'), ['1'])]
    tasks = [attributes([s], s.name) for s in received(batches) if s.name == 'task.execute']
    assert {t['task.id']: t['chapter.reused_references'] for t in tasks} == expected

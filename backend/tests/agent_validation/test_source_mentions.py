"""实际逐处任务中提及与身份决定分离。"""
import json
from uuid import uuid4

from tests.simplification_baseline import BACKEND, workload
from .controlled import CHAPTER, provider
from .test_admission import execute


def test_mentions_survive_independently():
    assert not (BACKEND / '.env').exists()
    raw = '张明、张宁。\n老张，他自己。\n老张，他自己。刚才说话的人。'
    people = [dict(name=name, excerpt=name, id=str(i), source='manual', mentioned_only=False,
                   start=i*3, end=i*3+2) for i, name in enumerate(['张明', '张宁'])]
    candidates = [dict(target=p['id'], evidence=dict(unit=1, excerpt=p['name']),
                       reason='同姓'+p['name'], uncertainty='未说明全名') for p in people]
    mentions = [dict(unit=1, excerpt='张明', kind='姓名'),
                dict(unit=2, excerpt='老张', kind='称谓', candidates=candidates),
                dict(unit=3, excerpt='老张', kind='称谓', candidates=candidates[:1]),
                dict(unit=3, excerpt='刚才说话的人', kind='描述'),
                dict(unit=3, excerpt='自己', kind='描述'), dict(unit=2, excerpt='他', kind='姓名'),
                dict(unit=4, excerpt='老张', kind='称谓')]
    invalid = dict(mentions[1], candidates=[dict(candidates[0], target='missing')])
    reference = dict(excerpt='他', occurrence=1, targets=['0'], role='主体', reason='承接', certainty='有倾向',
                     evidence=['张明'])
    with workload(iter([(json.dumps(dict(mentions=mentions)), 'stop'),
                        (json.dumps(dict(mentions=[invalid], references=[reference])), 'stop')]),
                  worker_env={'JELLYFISH_SOURCE_AGENT': '1'}, provider_handler=provider) as (client, _, receipts, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        def save():
            client.patch(CHAPTER, json=dict(raw_text=raw, source_identities=people,
                         expected_basis_version=read()['basis_version'])).raise_for_status()

        save()
        worker = launch()
        accepted = client.post(CHAPTER+'/analysis/tasks', json=dict(
            request_id=str(uuid4()), scope='references', suggestion='核对老张', basis_version=read()['basis_version']))
        task = execute(client, worker, accepted)
        assert task['status'] == 'succeeded' and task['result']['applied'], task
        assert json.loads(receipts[-1]['request']['messages'][-1]['content']).get('suggestion') == '核对老张'
        assert len(json.loads(receipts[-1]['request']['messages'][-1]['content'])['units']) == 3
        saved = read()['understanding']
        rows = saved['source_mentions']
        assert not saved['references'] and rows == task['result']['source_mentions']
        assert [r['start'] for r in rows] == [0, raw.index('老张'), raw.rindex('老张'), raw.index('刚才')]
        assert [len(r['candidates']) for r in rows] == [0, 2, 1, 0]
        assert [c['evidence']['start'] for c in rows[1]['candidates']] == [0, 3]
        assert saved['mention_issues'] == [dict(unit=4, excerpt='老张', issue='unknown_unit')]
        accepted = client.post(CHAPTER+'/analysis/tasks', json=dict(
            request_id=str(uuid4()), scope='references', basis_version=read()['basis_version'],
            followup=dict(intent='reanalyze_with_new_budget', task_id=task['task_id'])))
        again = execute(client, worker, accepted)
        assert again['status'] == 'succeeded' and again['result']['applied'], again
        updated = read()['understanding']
        assert updated['mention_issues'][0]['issue'] == 'unknown_identity'
        assert updated['references'][0]['start'] == raw.index('他')
        assert updated['source_mentions'] == rows
        people[0]['name'] = '张先生'
        save()
        assert read()['raw_text'] == raw and read()['understanding']['source_mentions'] == rows


def test_mention_location_and_candidate_failures_are_local():
    from app.core.contracts.source_analysis import ReferenceReading
    from app.services.chapters.source_mentions import locate_mentions

    raw = '张明看张明，老张。\n张明。'
    first = dict(unit=1, excerpt='张明', kind='姓名')
    candidate = dict(target='a', evidence=dict(unit=2, excerpt='张明'), reason='同名', uncertainty='无旁证')
    reading = ReferenceReading.model_validate(dict(mentions=[
        first, dict(first, occurrence=1), dict(first, occurrence=2), dict(first, unit=2),
        dict(unit=1, excerpt='老张', kind='称谓', candidates=[candidate, dict(candidate, target='b',
             evidence=dict(unit=1, excerpt='张明', occurrence=2))])]))
    rows, issues = locate_mentions(raw, [(0, raw.index('\n'))], reading.mentions, {'a'})
    assert [r['start'] for r in rows] == [0, 3, 6]
    assert rows[-1]['candidates'] == []
    assert [i['issue'] for i in issues] == ['ambiguous', 'not_readable', 'not_readable', 'unknown_identity']

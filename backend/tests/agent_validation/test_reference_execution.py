"""默认章节执行路径下全章与选段的逐处指代。"""
import json
from uuid import uuid4

import pytest

from app.services.chapters.reference_use import reference_use
from tests.simplification_baseline import BACKEND, workload
from .controlled import CHAPTER, provider, task_cap
from .test_admission import execute


@pytest.mark.parametrize('request_cap', [None, 2])
def test_reference_execution(request_cap):
    assert not (BACKEND / '.env').exists()
    raw = '密笺周宁。\n🌙师傅林渡，他开门。师傅阿旧，他关门。来者看不清。陌生人按铃。'
    people = [dict(id=key, name=name, excerpt=name, source='manual', mentioned_only=False,
                   start=raw.index(name), end=raw.index(name)+2)
              for key, name in [('a', '林渡'), ('b', '阿旧'), ('c', '周宁')]]
    refs = [dict(excerpt=word, occurrence=n, targets=[key], role='主体', certainty='已确定',
                 reason='同句称谓与姓名', evidence=[quote])
            for n, key, quote in [(1, 'a', '师傅林渡'), (2, 'b', '师傅阿旧')] for word in ('师傅', '他')]
    refs.append(dict(excerpt='来者', targets=[], candidates=['a', 'b'], role='主体', certainty='未知',
                     evidence=['来者看不清'], reason='看不清'))
    inquiry = dict(unit=2, excerpt='陌生人', kind='描述', question=dict(kind='漏人', impact='按铃者不明',
                   suggestion='核实来人', counterevidence=[dict(unit=2, excerpt='陌生人按铃')]))
    mentions = [inquiry, dict(unit=2, excerpt='他', occurrence=1, kind='姓名')]
    replies = [(json.dumps(dict(references=refs, mentions=mentions)), 'stop')]
    with workload(iter(replies), worker_env=task_cap(request_cap),
                  provider_handler=provider) as (client, _, calls, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        source = dict(raw_text=raw, source_identities=people)
        client.patch(CHAPTER, json=dict(**source, expected_basis_version=read()['basis_version'])).raise_for_status()
        before = read()
        worker = launch()
        task = execute(client, worker, client.post(CHAPTER + '/analysis/tasks', json=dict(
            request_id=str(uuid4()), scope='references', basis_version=before['basis_version'])))
        assert task['status'] == 'succeeded' and task['result']['applied'], task
        budget = task['result']['budget']
        assert budget['task']['limits']['requests'] == (request_cap or 3)
        assert budget['task']['used']['requests'] == budget['operation']['used']['requests'] == len(calls) == 1
        saved = read()
        assert saved['source_identities'] == before['source_identities']
        rows = saved['understanding']['references']
        assert rows == task['result']['references']
        assert [(r['start'], r['targets']) for r in rows] == [(7, ['a']), (12, ['a']), (16, ['b']), (21, ['b']), (25, [])]
        assert rows[-1]['candidates'] == ['a', 'b']
        assert reference_use(saved, rows[-1], '身份').status == '依赖未决'
        assert reference_use(saved, rows[1], '身份').targets == ('a',)
        pending, = saved['understanding']['source_mentions']
        assert pending['start'] == 31 and pending['question']['kind'] == '漏人'
        assert [r['evidence'][0]['start'] for r in rows] == [7, 7, 16, 16, 25]
        assert '密笺周宁' in calls[0]['request']['messages'][-1]['content']
        search = dict(type='function', id='check', function=dict(name='search_source',
                      arguments=json.dumps(dict(query='师傅'))))
        replies.extend([([search], 'tool_calls'), (json.dumps(dict(references=refs)), 'stop')])
        draft = execute(client, worker, client.post('/api/v1/studio/chapters/drafts/analysis/tasks', json=dict(
            **source, request_id=str(uuid4()), scope='references', chapter_id='chapter', project_id='project',
            draft_id=str(uuid4()), spans=[dict(start=6, end=31)])))
        assert draft['status'] == 'succeeded', draft
        result = draft['result']
        assert result['budget']['task']['limits']['requests'] == (request_cap or 3)
        assert read() == saved
        assert result['references'] == rows
        assert len(calls) == 3
        for call in calls[1:]:
            body = json.dumps(call['request'], ensure_ascii=False)
            assert all(text not in body for text in ('周宁', '密笺', '陌生人按铃'))
        payload = json.loads(calls[1]['request']['messages'][-1]['content'])
        assert [r['id'] for r in payload['identities']] == ['a', 'b']
        assert '师傅' in calls[2]['request']['messages'][-1]['content']
        for layer in ('task', 'operation'):
            used = result['budget'][layer]['used']
            assert used['requests'] == 2 and used['tools'] == 1
        print(task['task_id'], budget['task']['remaining'], draft['task_id'], result['budget']['task']['remaining'])

        # 再次局部核对，模型试图把未登记的按铃者指给既有身份。
        conflict = dict(refs[0], excerpt='陌生人', evidence=['陌生人按铃'])
        replies.append((json.dumps(dict(references=[*refs, conflict], mentions=[dict(inquiry, unit=1,
                        question=dict(inquiry['question'], counterevidence=[dict(unit=1, excerpt='陌生人按铃')]))])), 'stop'))
        local = execute(client, worker, client.post(CHAPTER + '/analysis/tasks', json=dict(
            request_id=str(uuid4()), scope='references', basis_version=saved['basis_version'],
            spans=[dict(start=6, end=len(raw))],
            followup=dict(intent='reanalyze_with_new_budget', task_id=task['task_id']))))
        assert local['status'] == 'succeeded' and local['result']['applied'], local
        assert len(calls) == 4 and '周宁' not in json.dumps(calls[-1]['request'], ensure_ascii=False)
        progress = local['result']['reference_progress']
        assert progress['verified'] == [7, 12, 16, 21, 25] and not progress['complete']
        assert [(i['start'], i['issue']) for i in progress['issues']] == [(31, 'identity_question')]
        after = read()
        assert after['source_identities'] == before['source_identities']
        assert after['understanding']['references'] == rows

"""主动选文与整章分析分别受理，候选不覆盖手写决定。"""
from hashlib import sha256
import json
from uuid import uuid4

import pytest

from .controlled import BACKEND, CHAPTER, provider, workload
from .shooting_baseline import DRAFT
from .test_admission import execute


@pytest.mark.parametrize('stale', [False, True])
def test_selected_notes_and_independent_check(stale):
    assert not (BACKEND / '.env').exists()
    draft = DRAFT.split('/analysis')[0]
    project = '?project_id=project'
    raw = '大雨停了。\n小舟靠岸。\n大雨不停，禁止航拍。\n未选旁白。\n末镜黑场。下集身份揭晓。'

    def span(text):
        start = raw.index(text)
        return dict(start=start, end=start + len(text))

    def answer(_request):
        return json.dumps(dict(shooting_notes=[
            dict(text=text, source_numbers=[source], scene_numbers=[1], kind=kind, conflict_excerpt=excerpt)
            for text, source, kind, excerpt in [
                ('禁止航拍', 1, 'explicit', ''), ('采用近景', 1, 'suggestion', ''),
                ('待核天气', 1, 'pending', ''), ('大雨不停', 1, 'conflict', '大雨停了'),
                ('末镜黑场', 2, 'handoff', ''), ('下集身份揭晓', 2, 'future', '')]]), ensure_ascii=False)

    replies = [(answer, 'stop'), ([({'content': '{"issues":[]}'}, 'stop')], 'chunks')]
    with workload(iter(replies), provider_handler=provider) as (client, _, receipts, launch):
        def get(path):
            return client.get(path).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=raw, expected_basis_version=get(CHAPTER)['basis_version'])).raise_for_status()
        body = dict(stage='configure', revision=0, source_version=sha256(raw.encode()).hexdigest(),
                    scenes=[dict(id='a', title='一', span=span('大雨停了。')), dict(id='b', title='二', span=span('小舟靠岸。'))],
                    source_notes=[dict(id='rain', span=span('大雨不停，禁止航拍。'), category='shooting'),
                                  dict(id='other', span=span('未选旁白。')),
                                  dict(id='end', span=span('末镜黑场。下集身份揭晓。'), category='cross_episode')])
        client.put(draft + project, json=body).raise_for_status()
        manual = dict(id='manual', text='手写决定')
        edit = dict(revision=1, scope='shared_notes', scene_id='a', shooting_notes=[manual])
        client.put(draft + '/context' + project, json=edit).raise_for_status()
        selection = dict(revision=2, source_note_ids=['rain', 'end'])
        path = draft + '/note-extraction' + project
        request = '&request_id=' + str(uuid4())
        accepted = client.post(path + request, json=selection)
        task = accepted.raise_for_status().json()['data']['task_id']
        assert client.post(path + request, json=selection).json()['data']['reused']
        if stale:
            client.put(draft + '/context' + project, json=dict(edit, revision=2, shooting_notes=[])).raise_for_status()
        worker = launch()
        result = execute(client, worker, accepted)
        if stale:
            assert result['status'] == 'failed' and not receipts, (result.get('error'), len(receipts))
            return
        assert result['status'] == 'succeeded', result
        assert [note['kind'] for note in result['result']['shooting_notes']] == [
            'explicit', 'suggestion', 'pending', 'conflict', 'handoff', 'future']
        assert len(receipts) == 1
        messages = receipts[0]['request']['messages']
        content = json.loads(messages[-1]['content'])
        assert content['scene_titles'] == ['一', '二'] and content['scene_evidence'] == [['大雨停了'], []]
        assert [s['excerpt'] for s in content['selected_notes']] == ['大雨不停，禁止航拍。', '末镜黑场。下集身份揭晓。']
        assert '未选旁白' not in str(messages) and '手写决定' not in str(messages)
        assert '模型请求 0/5' in messages[0]['content'] and '/120 秒' in messages[0]['content']
        preview = get(path + '&task_id=' + task)['notes']
        assert [(n['text'], n['choice']) for n in preview] == [
            ('禁止航拍', 'adopt'), ('采用近景', 'review'), ('待核天气', 'review'), ('大雨不停', 'review'), ('末镜黑场', 'adopt')]
        assert preview[3]['conflict_span'] == span('大雨停了')
        assert preview[3]['source_note_ids'] == ['rain'] and preview[3]['scene_ids'] == ['a']
        assert preview[4]['source_note_ids'] == ['end'] and preview[4]['scene_ids'] == ['b']
        assert get(draft + project)['shooting_notes'][0]['text'] == manual['text']
        size = len(json.dumps(receipts[0]['request'], ensure_ascii=False, separators=(',', ':')).encode())
        print(task, result['usage']['plan'], size)
        assert result['usage']['plan']['estimated_input'] == size
        check = draft + '/notes' + project
        second = client.post(check + request + '&revision=2')
        assert second.raise_for_status().json()['data']['task_id'] != task
        report = execute(client, worker, second)
        assert report['status'] == 'succeeded', report.get('error')
        assert get(check)['status'] == 'succeeded' and get(path + '&task_id=' + task)['notes'] == preview
        assert len(receipts) == 2
        messages = receipts[1]['request']['messages']
        assert '模型请求 0/6' in messages[0]['content'] and '/180 秒' in messages[0]['content']
        data = json.loads(messages[-1]['content'])
        assert data['script_text'] == raw and data['shooting_preparation']['notes'][0]['text'] == manual['text']
        size = len(json.dumps(receipts[1]['request'], ensure_ascii=False, separators=(',', ':')).encode())
        assert report['usage']['plan']['estimated_input'] == size + result['usage']['plan']['estimated_input']
        for entry, expected in ((result, result['usage']['plan']['estimated_input']), (report, size)):
            stages = entry['usage']['stages'].values()
            assert sum(stage['requests'] for stage in stages) == 1
            assert sum(stage['estimated_input'] for stage in stages) == expected
        print(second.json()['data']['task_id'], report['usage']['plan'], size)


def test_note_extraction_reclaim_obeys_both_limits():
    from app.models.task import Task
    from app.services.directing.task_budget import BudgetExceeded, ChapterBudget

    task = Task(id='extract', kind='directing_note_extract', target_type='storyboard_note_extraction',
                target_id='draft', input_snapshot={'note_limits': dict(requests=9, seconds=300)},
                execution_progress={'notes_basis': 'accepted', 'notes': {'budget_usage': {'requests': 4}}})
    budget = ChapterBudget.for_task(task, 300)
    assert (budget.requests, budget.limit_seconds) == (5, 120)
    budget.start_request(['第五次'])
    with pytest.raises(BudgetExceeded, match='请求次数已达上限'):
        budget.start_request(['第六次'])
    task.execution_state = {'used_seconds': 120}
    with pytest.raises(TimeoutError):
        ChapterBudget.for_task(task, 300).start_request(['超时'])
    task.input_snapshot['note_limits'] = dict(requests=2, seconds=60)
    budget = ChapterBudget.for_task(task, 45)
    assert (budget.requests, budget.limit_seconds) == (2, 45)

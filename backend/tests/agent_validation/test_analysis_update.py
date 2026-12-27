"""按提交时的有效覆盖收窄更新授权。"""
import json
from uuid import uuid4

import pytest

from app.services.chapters.analysis_scope import gaps, retain
from tests.simplification_baseline import workload
from .controlled import CHAPTER, provider, task_cap
from .test_admission import execute
from .test_analysis_selection import locations
from .test_owner_correction import call, feedback

TEXT = '序章。疑问。已知。新句。人工。🌙灯。尾声。'
SPANS = [dict(start=1, end=18)]


def answer(*quotes):
    return json.dumps(dict(classifications=[dict(excerpt=q, category='背景设定') for q in quotes]))


@pytest.mark.parametrize('request_cap', [None, 2])
def test_update(request_cap):
    initial = json.loads(answer('序章。', '已知。', '旧句。'))
    initial['classifications'].insert(1, dict(excerpt='疑问。', category='待定事项', question='保留吗'))
    for index, row in enumerate(initial['classifications']):
        row['start'] = index * 3
    def checked(request):
        matches = feedback(request, 'search_source')['matches']
        return answer('疑问。', '新句。', matches[0]['context'])

    responses = [(json.dumps(initial), 'stop'), (call('search_source', query='🌙灯'), 'tool_calls'),
                 (checked, 'stop')]
    with workload(iter(responses), worker_env=task_cap(request_cap),
                  provider_handler=provider) as (client, _, calls, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        def save(**values):
            client.patch(CHAPTER, json=dict(**values, expected_basis_version=read()['basis_version'])).raise_for_status()

        fixed = dict(id='fixed', category='拍摄要求', start=12, end=15, excerpt='人工。')
        save(raw_text=TEXT.replace('新句', '旧句'), source_classifications=[fixed])
        endpoint = CHAPTER + '/analysis/tasks'
        worker = launch()
        seed = dict(request_id='seed', scope='classification', basis_version=read()['basis_version'])
        prior = execute(client, worker, client.post(endpoint, json=seed))
        assert prior['status'] == 'succeeded', prior['error']
        old = read()
        save(raw_text=TEXT)
        # 改稿使相邻的人工决定也需复核。提交更新前明确确认它。
        save(source_classifications=[*read()['source_classifications'][:4], fixed])
        before = read()
        rows = before['source_classifications']
        assert rows[1]['question'] and rows[3]['needs_review'], rows
        body = dict(request_id='update', scope='update', spans=SPANS, basis_version=before['basis_version'],
                    followup=dict(task_id=prior['task_id'], intent='reanalyze_with_new_budget'))
        stale = client.post(endpoint, json=dict(body, basis_version=old['basis_version']))
        assert stale.status_code == 409 and len(calls) == 1
        task = execute(client, worker, client.post(endpoint, json=body))
        assert task['status'] == 'succeeded', task['error']
        _, first, searched = calls
        payload = json.loads(first['request']['messages'][1]['content'])
        assert payload['segment_start'] == 3 and payload['raw_text'] == '疑问。   新句。   🌙灯。'
        assert all(word not in str(calls[1:]) for word in ('序章', '已知', '旧句', '人工。', '尾声'))
        assert locations(feedback(searched['request'], 'search_source')['matches']) == [(15, 17, '🌙灯')]
        result = task['result']
        assert task['result']['budget']['task']['limits']['requests'] == (request_cap or 3)
        print(task['task_id'], result['goal'])
        assert result['goal']['target'] == result['budget']['accepted']['ranges'] == [[3, 6], [9, 12], [15, 18]]
        for layer in ('task', 'operation'):
            used = result['budget'][layer]['used']
            assert (used['requests'], used['tools']) == (2, 1)
        assert result['goal']['complete'] and result['applied']
        assert locations(result['classifications']) == [(3, 6, '疑问。'), (9, 12, '新句。'), (15, 18, '🌙灯。')]
        after = read()
        saved = after['source_classifications']
        assert saved[::2] == rows[::2]
        assert locations(saved[1::2]) == locations(result['classifications'])
        filled = dict(body, request_id='filled', basis_version=after['basis_version'])
        response = client.post(endpoint, json=filled)
        assert response.status_code == 409 and '选定范围已完成分析' in response.text
        invalid = client.post(endpoint, json=dict(filled, spans=[dict(start=0, end=22)]))
        assert invalid.status_code == 422 and len(calls) == 3


@pytest.mark.parametrize('request_cap', [None, 2])
def test_update_draft(request_cap):
    manual = dict(id='manual', category='拍摄要求', start=0, end=3, excerpt='序章。')
    body = dict(request_id='draft', project_id='project', draft_id=str(uuid4()), raw_text=TEXT,
                scope='update', spans=[dict(start=1, end=6)], source_classifications=[manual])
    endpoint = CHAPTER.removesuffix('/chapter') + '/drafts/analysis/tasks'
    with workload(iter([(answer('疑问。'), 'stop')]), worker_env=task_cap(request_cap),
                  provider_handler=provider) as (client, _, calls, launch):
        task = execute(client, launch(), client.post(endpoint, json=body))
        assert task['result']['budget']['task']['limits']['requests'] == (request_cap or 3)
        assert task['status'] == 'succeeded', task['error']
        result = task['result']
        print(task['task_id'], result['goal'])
        assert result['goal']['target'] == [[3, 6]] and result['goal']['complete']
        assert locations(result['classifications']) == [(0, 3, '序章。'), (3, 6, '疑问。')]
        assert result['classifications'][0]['id'] == 'manual'
        received, = calls
        payload = json.loads(received['request']['messages'][1]['content'])
        assert payload['raw_text'] == '疑问。' and payload['segment_start'] == 3
        filled = dict(body, request_id='complete', source_classifications=result['classifications'])
        response = client.post(endpoint, json=filled)
        assert response.status_code == 409 and '选定范围已完成分析' in response.text
        assert len(calls) == 1


def test_update_does_not_validate_changed_neighbor_by_splitting_an_old_quote():
    text = '雨🌧。  雨🌧。'
    row = dict(id='auto-0-8', start=0, end=8, excerpt='雨🌧。  雪❄。', category='剧情正文')
    spans = list(gaps(text, [row], [[0, 3]]))
    assert spans == [[0, 3]]
    kept = list(retain([row], spans, text))
    assert list(gaps(text, kept, [[5, 8]])) == [[5, 8]]

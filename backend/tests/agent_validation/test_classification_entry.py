"""单独分类只在交付位置更新，规则、复用和模型判断分别核对。"""
import json
from uuid import uuid4

import pytest

from app.services.chapters.analysis_scope import gaps, retain
from tests.simplification_baseline import BACKEND, workload
from .controlled import CHAPTER, provider, task_cap
from .test_admission import execute
from .test_first_read import call


def test_split_automatic_around_manual_and_repeated_text():
    text = '雨🌧。  雨🌧。'
    auto = dict(id='auto-0-8', start=0, end=8, excerpt=text, category='剧情正文')
    manual = dict(id='manual', start=1, end=2, excerpt='🌧', category='背景设定')
    rows = list(retain([auto, manual], [[1, 3], [5, 7]], text))
    assert rows == [dict(auto, id='auto-0-1', end=1, excerpt='雨'),
                    dict(auto, id='auto-7-8', start=7, excerpt='。'), manual]
    assert list(gaps(text, rows, [[0, len(text)]])) == [[2, 7]]


@pytest.mark.parametrize('request_cap', [None, 2])
def test_classification_entry(request_cap):
    assert not (BACKEND / '.env').exists()
    raw = '镜01\n雨🌧。雨🌧。\n北城无夏。\n禁止航拍。\n待补。'
    manual = dict(id='manual', start=6, end=7, excerpt='。', category='文档信息')
    first = [dict(start=0, excerpt='镜01', category='剧本结构', marker='镜号'),
             dict(start=4, excerpt='雨🌧。雨🌧。', category='剧情正文', keep=['故事身份']),
             dict(start=11, excerpt='北城无夏。', category='背景设定'),
             dict(start=17, excerpt='禁止航拍。', category='拍摄要求', marker='拍摄约束')]
    second = [dict(start=8, excerpt='🌧', category='背景设定'),
              dict(start=23, excerpt='待补。', category='待定事项')]
    replies = iter([(json.dumps(dict(classifications=first)), 'stop'),
                    ([call('rain', query='雨🌧。')], 'tool_calls'),
                    (json.dumps(dict(classifications=second)), 'stop')])
    with workload(replies, worker_env=task_cap(request_cap),
                  provider_handler=provider) as (client, _, calls, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=raw, source_classifications=[manual],
                                        expected_basis_version=read()['basis_version'])).raise_for_status()
        protected, = read()['source_classifications']
        worker = launch()
        followup = {}
        for index, remaining in enumerate(([[22, 26]], []), 1):
            submitted = client.post(CHAPTER + '/analysis/tasks', json=dict(
                scope='classification', request_id=f'classify-{index}', basis_version=read()['basis_version'], **followup))
            assert submitted.status_code == 201, submitted.text
            task = execute(client, worker, submitted)
            assert task['status'] == 'succeeded', task
            followup = dict(followup=dict(intent='reanalyze_with_new_budget', task_id=task['task_id']))
            result = task['result']
            assert task['result']['budget']['task']['limits']['requests'] == (request_cap or 3)
            print(task['task_id'], result.get('goal'), result['classification_progress'])
            assert len(calls) == (1 if index == 1 else 3)
            request = calls[-index]['request']
            if index == 2:
                feedback = calls[-1]['request']['messages'][-1]
                assert feedback['role'] == 'tool'
                assert [m['start'] for m in json.loads(feedback['content'])['matches']] == [4, 7]
            assert 'content-classification@' in request['messages'][0]['content']
            assert [tool['function']['name'] for tool in request['tools']] == ['search_source']
            assert json.loads(request['messages'][-1]['content'])['raw_text'] == raw
            assert result['budget']['task']['used']['requests'] == index
            assert result['goal'] == dict(target=[[0, 26]], remaining=remaining,
                                          complete=not remaining, adopted_events=[])
            assert result['classification_progress']['rules'] == [dict(start=0, end=3)]
            chapter = read()
            rows = chapter['source_classifications']
            assert chapter['raw_text'] == raw and protected in rows
            assert all(raw[row['start']:row['end']] == row['excerpt'] for row in rows)
            assert not any(chapter['understanding'].get(k) for k in ('identity_reading', 'events', 'outline'))
            assert client.get('/api/v1/film/tasks/' + task['task_id'] + '/result').json()['data'] == task
        assert [r['excerpt'] for r in rows] == ['镜01', '雨🌧', '。', '雨', '🌧', '。', '北城无夏。', '禁止航拍。', '待补。']
        assert rows[3]['keep'] == rows[5]['keep'] == ['故事身份']
        assert rows[4]['category'] == '背景设定'
        assert dict(start=11, end=16) in result['classification_progress']['reused']


def test_classification_uses_only_manual_and_unambiguous_numbers():
    assert not (BACKEND / '.env').exists()
    raw = '镜01\n北城。'
    manual = dict(id='manual', start=4, end=7, excerpt='北城。', category='背景设定')
    with workload(iter([('{}', 'stop')]), provider_handler=provider) as (client, _, calls, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=raw, source_classifications=[manual],
                                        expected_basis_version=read()['basis_version'])).raise_for_status()
        submitted = client.post(CHAPTER + '/analysis/tasks', json=dict(
            scope='classification', request_id='rules', basis_version=read()['basis_version']))
        worker = launch()
        task = execute(client, worker, submitted)
        assert not calls
        assert task['status'] == 'succeeded', task
        result = task['result']
        print(task['task_id'], result['goal'], result['classification_progress'])
        assert result['budget']['task']['used']['requests'] == 0
        assert result['goal']['complete']
        assert result['classification_progress'] == dict(
            rules=[dict(start=0, end=3)], reused=[dict(start=4, end=7)], unchanged=[])
        marker, setting = read()['source_classifications']
        assert marker['marker'] == '镜号' and setting['id'] == manual['id']
        original = read()
        draft = dict(project_id='project', chapter_id='chapter', draft_id=str(uuid4()), raw_text='北城。',
                     source_classifications=[dict(manual, start=0, end=3)],
                     scope='classification', request_id='manual')
        endpoint = CHAPTER.removesuffix('/chapter') + '/drafts/analysis/tasks'
        task = execute(client, worker, client.post(endpoint, json=draft))
        assert task['status'] == 'succeeded', task
        result = task['result']
        print(task['task_id'], result['goal'], result['classification_progress'])
        assert result['classification_progress'] == dict(
            rules=[], reused=[dict(start=0, end=3)], unchanged=[])
        assert result['goal']['complete'] and result['classifications'] == [dict(setting, start=0, end=3)]
        assert read() == original and not calls

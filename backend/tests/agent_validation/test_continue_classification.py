"""修改工作稿时只补查变化部分，仍按原操作累计。"""
import json
import os
from uuid import uuid4

import pytest

from tests.isolated_mysql import TARGET_ENV
from tests.simplification_baseline import workload
from .controlled import provider
from .test_admission import execute


def classify(request):
    text = json.loads(request['messages'][-1]['content'])['raw_text']
    rows = [dict(excerpt=line, category='剧情正文') for line in text.splitlines() if line.strip()]
    return json.dumps(dict(classifications=rows))


def test_continue_classification():
    path = '/api/v1/studio/chapters/drafts/analysis/tasks'
    with workload(iter([(classify, 'stop')] * 2), provider_handler=provider) as (client, _, calls, launch):
        body = dict(scope='classification', request_id='old', draft_id=str(uuid4()),
                    project_id='project', raw_text='雨停了。\n天亮了。')
        worker = launch()
        original = execute(client, worker, client.post(path, json=body))
        assert original['status'] == 'succeeded', original
        revise = dict(body, request_id='next', raw_text='雨停了。\n起风了。',
                      followup=dict(intent='revise', task_id=original['task_id']))
        child = execute(client, worker, client.post(path, json=revise))
        assert child['status'] == 'succeeded', child
        assert len(calls) == 2
        assert '雨停了' not in json.dumps(calls[-1]['request'], ensure_ascii=False)
        result = child['result']
        assert result['budget']['operation']['used']['requests'] == 2
        assert [r['excerpt'] for r in result['classifications']] == ['雨停了。', '起风了。']
        assert result['goal']['complete']
        assert result['classification_progress']['reused'] == [dict(start=0, end=4)]
        assert client.get(f"/api/v1/film/tasks/{original['task_id']}/result").json()['data'] == original
        assert client.post(path, json=revise).json()['data']['task_id'] == child['task_id']
        print(original['task_id'], child['task_id'], result['goal'])


def test_continue_after_local_explanation():
    from hashlib import sha256

    path = '/api/v1/studio/chapters/drafts/analysis/tasks'
    raw = '雨停了。\n起风了。'
    with workload(iter([(classify, 'stop')] * 3), provider_handler=provider) as (client, _, calls, launch):
        body = dict(scope='classification', request_id='old', draft_id=str(uuid4()), project_id='project', raw_text=raw)
        worker = launch()
        original = execute(client, worker, client.post(path, json=body))
        note = dict(id='wind', text='指室外', policy_version=2, excerpt='起风了。',
                    source_version=sha256(raw.encode()).hexdigest())
        revise = dict(body, request_id='next', source_explanations=[note],
                      followup=dict(intent='revise', task_id=original['task_id']))
        child = execute(client, worker, client.post(path, json=revise))
        assert child['status'] == 'succeeded', child
        assert '雨停了' not in json.dumps(calls[-1]['request'], ensure_ascii=False)
        payload = json.loads(calls[-1]['request']['messages'][-1]['content'])
        assert payload['explanations'][0]['text'] == '指室外'
        assert len(calls) == 2


def test_formal_classification_preserves_manual_decision():
    from .controlled import CHAPTER

    with workload(iter([(classify, 'stop')] * 2), provider_handler=provider) as (client, _, calls, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        def save(**fields):
            client.patch(CHAPTER, json=dict(fields, expected_basis_version=read()['basis_version'])).raise_for_status()

        save(raw_text='雨停了。\n天亮了。')
        path = CHAPTER + '/analysis/tasks'
        worker = launch()
        first = execute(client, worker, client.post(path, json=dict(
            request_id='first', scope='classification', basis_version=read()['basis_version'])))
        assert first['status'] == 'succeeded', first
        manual = dict(id='manual', excerpt='雨停了。', category='背景设定', start=0, end=4)
        save(raw_text='雨停了。\n起风了。', source_classifications=[manual])
        follow = dict(intent='revise', task_id=first['task_id'])
        child = execute(client, worker, client.post(path, json=dict(
            request_id='continue', scope='classification', basis_version=read()['basis_version'], followup=follow)))
        assert child['status'] == 'succeeded', child
        rows = read()['source_classifications']
        assert [(r['excerpt'], r['category']) for r in rows] == [('雨停了。', '背景设定'), ('起风了。', '剧情正文')]
        assert len(calls) == child['result']['budget']['operation']['used']['requests'] == 2
        assert '雨停了' not in json.dumps(calls[-1]['request'], ensure_ascii=False)


def test_changed_suggestion_cannot_certify_missing_judgment():
    path = '/api/v1/studio/chapters/drafts/analysis/tasks'
    partial = dict(classifications=[dict(start=0, excerpt='雨停了。', category='剧情正文')])
    with workload(iter([(classify, 'stop'), (json.dumps(partial), 'stop')]),
                  provider_handler=provider) as (client, _, calls, launch):
        body = dict(scope='classification', request_id='old', draft_id=str(uuid4()),
                    project_id='project', raw_text='雨停了。\n起风了。')
        worker = launch()
        original = execute(client, worker, client.post(path, json=body))
        revise = dict(body, request_id='next', suggestion='核对起风处',
                      source_classifications=original['result']['classifications'],
                      followup=dict(intent='revise', task_id=original['task_id']))
        child = execute(client, worker, client.post(path, json=revise))
        assert child['status'] == 'succeeded', child
        assert len(calls) == 2
        payload = json.loads(calls[-1]['request']['messages'][-1]['content'])
        assert payload['suggestion'] == '核对起风处' and payload['raw_text'] == body['raw_text']
        assert not child['result']['goal']['complete']
        assert child['result']['goal']['remaining'] == [[4, 9]]


def test_revision_with_unknown_response_does_not_resend():
    path = '/api/v1/studio/chapters/drafts/analysis/tasks'
    with workload(iter([('雨', 'unknown')]), provider_handler=provider) as (client, _, calls, launch):
        body = dict(scope='classification', request_id='old', draft_id=str(uuid4()),
                    project_id='project', raw_text='雨停了。')
        worker = launch()
        original = execute(client, worker, client.post(path, json=body))
        assert original['status'] == 'failed'
        assert original['result']['budget']['operation']['unknown']['output'] > 0
        revise = dict(body, request_id='next', raw_text='雨停了。起风了。',
                      followup=dict(intent='revise', task_id=original['task_id']))
        refusal = client.post(path, json=revise)
        assert refusal.status_code == 409 and 'CONFIRM_DUPLICATE_CHARGE' in refusal.text, refusal.text
        assert execute(client, worker, client.post(path, json=body)) == original
        assert len(calls) == 1


@pytest.mark.parametrize('mysql', [False, pytest.param(True, marks=pytest.mark.skipif(
    not os.getenv(TARGET_ENV), reason='requires fresh isolated MySQL'))])
def test_applied_classification_rechecks_only_dependent_references(mysql):
    from .controlled import CHAPTER
    from .test_mysql_budget import measured

    raw = '林渡说他出门。\n周宁说他留下。'
    people = [dict(name=name, excerpt=name, id=name, source='manual', mentioned_only=False,
                   start=raw.index(name), end=raw.index(name)+2) for name in ('林渡', '周宁')]
    refs = [dict(excerpt='他', occurrence=i, targets=[name], role='主体', reason='承接前文',
                 certainty='已确定', evidence=[name + '说']) for i, name in enumerate(('林渡', '周宁'), 1)]
    changed = dict(classifications=[dict(start=0, excerpt='林渡说他出门。', category='文档信息')])
    replies = [(json.dumps(dict(references=refs)), 'stop'), (json.dumps(changed), 'stop')]
    with workload(iter(replies), provider_handler=measured if mysql else provider, mysql=mysql) as (client, _, calls, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=raw, source_identities=people,
                     expected_basis_version=read()['basis_version'])).raise_for_status()
        path = CHAPTER + '/analysis/tasks'
        worker = launch()
        before = execute(client, worker, client.post(path, json=dict(
            request_id='refs', scope='references', basis_version=read()['basis_version'])))
        assert before['status'] == 'succeeded', before
        independent = read()['understanding']['references'][1]
        follow = dict(intent='reanalyze_with_new_budget', task_id=before['task_id'])
        body = dict(request_id='classify', scope='classification', followup=follow, basis_version=read()['basis_version'])
        if mysql:
            worker.terminate()
            worker.wait(timeout=15)
            worker = launch(interrupt='chapter-committed')
        submitted = client.post(path, json=body).raise_for_status()
        if mysql:
            assert worker.wait(timeout=40) == 82
            identity = submitted.json()['data']['task_id']
            receipt = client.get('/api/v1/film/tasks/' + identity + '/result').raise_for_status().json()['data']
            original = read()
            assert receipt['status'] == 'succeeded'
            worker = launch()
            submitted = client.post(path, json=body).raise_for_status()
            assert submitted.json()['data']['task_id'] == identity
        task = execute(client, worker, submitted)
        if mysql:
            assert task == receipt and read() == original
            print('分类查回', identity, task['result']['adoption'])
        assert task['result']['adoption']['before'] == body['basis_version']
        assert task['status'] == 'succeeded' and task['result']['applied'], task
        after = read()
        assert task['result']['adoption']['after'] == after['basis_version']
        left, right = after['understanding']['references']
        assert left.get('needs_review') and right == independent
        assert len(calls) == 2

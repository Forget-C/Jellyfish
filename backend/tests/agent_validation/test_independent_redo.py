"""从首次分析切换分类时，只有明确重做才能获得新操作额度。"""
import json

from tests.simplification_baseline import workload
from .controlled import CHAPTER, provider
from .handover import passage
from .test_admission import execute


def test_switch_then_independent_redo():
    text = '雨停了。'

    def classify(request):
        assert json.loads(request['messages'][-1]['content'])['raw_text'] == text
        if 'content-classification@' in request['messages'][0]['content']:
            return json.dumps(dict(classifications=[dict(start=0, excerpt=text, category='背景设定')]))
        return json.dumps(dict(classifications=[passage(text, '雨停了')]))

    with workload(iter([(classify, 'stop')] * 3), provider_handler=provider) as (client, _, calls, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=text, expected_basis_version=read()['basis_version'])).raise_for_status()
        worker = launch()
        path = CHAPTER + '/analysis/tasks'
        first = execute(client, worker, client.post(path, json=dict(request_id='first')))
        assert first['result']['goal']['complete']
        change = dict(request_id='switch', scope='classification', basis_version=read()['basis_version'])
        switched = execute(client, worker, client.post(path, json=change))
        assert switched['status'] == 'succeeded', switched
        assert switched['result']['budget']['operation']['used']['requests'] == len(calls) == 2
        assert client.post(path, json=dict(change, request_id='fresh', basis_version=read()['basis_version'])).status_code == 409
        redo = dict(change, request_id='redo', basis_version=read()['basis_version'],
                    followup=dict(task_id=switched['task_id'], intent='reanalyze_with_new_budget'))
        new = execute(client, worker, client.post(path, json=redo))
        assert new['status'] == 'succeeded' and new['task_id'] != switched['task_id']
        assert new['result']['budget']['operation']['used']['requests'] == 1
        assert new['result']['goal']['target'] == [[0, 4]]
        assert execute(client, worker, client.post(path, json=redo)) == new
        assert execute(client, worker, client.post(path, json=change)) == switched
        assert read()['source_classifications'][0]['category'] == '背景设定'
        assert len(calls) == 3
        print(first['task_id'], switched['task_id'], new['task_id'])


def test_draft_duplicate_confirmation_is_bound_to_original_text():
    from uuid import uuid4

    with workload(iter([('', 'unknown')]), provider_handler=provider) as (client, _, calls, launch):
        path = CHAPTER.removesuffix('/chapter') + '/drafts/analysis/tasks'
        body = dict(project_id='project', raw_text='雨停了。', draft_id=str(uuid4()),
                    scope='classification', request_id='first')
        first = execute(client, launch(), client.post(path, json=body))
        assert first['error_code'] == 'chapter_request_unknown'
        followup = dict(task_id=first['task_id'], intent='reanalyze_with_new_budget')
        redo = dict(body, request_id='redo', followup=followup)
        for value in (None, False):
            if value is not None:
                followup['accept_duplicate_charge'] = value
            denied = client.post(path, json=redo)
            assert denied.status_code == 409 and denied.json()['data']['code'] == 'CONFIRM_DUPLICATE_CHARGE'
        followup['accept_duplicate_charge'] = True
        assert client.post(path, json=dict(redo, raw_text='风停了。')).status_code == 409
        assert len(calls) == 1


def test_redo_does_not_inherit_extension():
    from tests.simplification_baseline import wait_for
    from .handover import candidate, inputs
    from .test_first_read import call

    text = inputs().raw_text

    def respond(request):
        messages = request['messages']
        if 'content-classification@' in messages[0]['content']:
            return json.dumps(dict(classifications=[dict(start=0, excerpt=text, category='剧情正文')]))
        assert '工程师' in messages[-1]['content']
        return json.dumps(candidate(), ensure_ascii=False)

    rounds = [([call('first', query='工程师')], 'tool_calls'), (respond, 'stop'), (respond, 'stop')]
    limits = dict(JELLYFISH_SOURCE_AGENT='1', JELLYFISH_SOURCE_LIMITS='{"operation":{"requests":1}}')
    with workload(iter(rounds), worker_env=limits, provider_handler=provider,
                  variant='C', candidate_requests=3) as (client, _, calls, launch):
        def read(url):
            return client.get(url).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=text, expected_basis_version=read(CHAPTER)['basis_version'])).raise_for_status()
        path = CHAPTER + '/analysis/tasks'
        worker = launch()
        first = client.post(path, json=dict(request_id='first', interactive=True)).raise_for_status()
        key = first.json()['data']['task_id']
        task = '/api/v1/film/tasks/' + key
        wait_for(worker, lambda: read(task + '/status')['stage'] in ('awaiting_source_answer', 'finished'))
        question = read(task + '/result')['result']['pending']
        decision = dict(task_id=key, question_id=question['id'], action='extend', amount=1)
        client.post(path, json=dict(request_id='extend', decision=decision)).raise_for_status()
        original = execute(client, worker, first)
        assert original['result']['budget']['operation']['limits']['requests'] == len(calls) == 2
        redo = dict(request_id='redo', scope='classification', basis_version=read(CHAPTER)['basis_version'],
                    followup=dict(task_id=key, intent='reanalyze_with_new_budget'))
        new = execute(client, worker, client.post(path, json=redo))
        assert new['status'] == 'succeeded', new
        assert new['result']['budget']['operation']['limits']['requests'] == 1
        assert read(task + '/result') == original and len(calls) == 3
        print(key, new['task_id'])

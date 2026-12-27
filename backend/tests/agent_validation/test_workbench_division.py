"""独立工作台使用原章节快照和任务，采用另经预览确认。"""
import json

from .controlled import CHAPTER, wait_for, workload
from .shooting_baseline import DIRECTING, SOURCE, measure, stream_provider, submit


def test_workbench_division_accounts_for_the_original_request():
    result, opened, receipts = measure('bench')
    assert result['status'] == 'succeeded'
    receipt, = receipts
    messages = receipt['request']['messages']
    assert json.loads(messages[-1]['content'])['script_text'] == SOURCE == opened['raw_text']
    assert [scene['excerpt'] for scene in opened['result']['scenes']] == ['前厅点灯。', '次日，后院下雨。']
    assert result['usage']['plan']['requests'] == 1
    assert result['usage']['plan']['estimated_input'] == receipt['size']


def test_workbench_replay_and_manual_adoption_are_chapter_bound():
    with workload('bench', provider_handler=stream_provider) as (client, _, receipts, launch):
        def get(path):
            return client.get(path).raise_for_status().json()['data']

        client.post(CHAPTER.rsplit('/', 1)[0], json=dict(
            id='another', project_id='project', index=2, title='章节', raw_text=SOURCE,
        )).raise_for_status()
        _, task, read = submit(client, get, 'bench', 'bench')
        base = DIRECTING + '/division'
        other = DIRECTING.rsplit('/', 1)[0] + '/another/division'
        version = get(DIRECTING)['source_version']
        body = dict(source_version=version, request_id='baseline')
        assert client.post(base + '/tasks', json=dict(body, source_version='wrong')).status_code == 409
        assert client.post(base + '/tasks', json=dict(body, source_version='wrong', request_id='new')).status_code == 409
        worker = launch()
        wait_for(worker, lambda: get(read)['analysis']['status'] == 'succeeded')
        replay = client.post(base + '/tasks', json=body).raise_for_status().json()['data']
        assert replay['task_id'] == task and replay['reused']
        assert client.get(other + '/analyses/' + task).status_code == 422
        assert get(other + '/history')['total'] == 0
        assert get(read)['analysis']['save_relation'] == 'unsaved'
        draft = dict(source_version=version, source_task_id=task, baseline=[], lineage=[],
                     exited_sequence_ids=[], members=[
                         dict(key='a', title='人工改名', span=dict(start=0, end=5)),
                         dict(key='b', title='后院', span=dict(start=5, end=13))])
        assert client.post(other + '/preview', json=draft).status_code == 422
        preview = client.post(base + '/preview', json=draft).raise_for_status().json()['data']
        save = dict(request_id='save', draft=draft, preview_token=preview['preview_token'])
        saved = client.put(base, json=save).raise_for_status().json()['data']
        assert saved == get(base + '/receipts/save')
        identity = saved['chapter']['current_version']['id']
        assert client.get(other + '/versions/' + identity).status_code == 422
        detail = get(base + '/versions/' + identity)
        assert detail['version']['source_task_id'] == task
        rows = detail['chapter']['sequences']
        assert [row['title'] for row in rows] == ['人工改名', '后院']
        assert [row['span'] for row in rows] == [dict(start=0, end=5), dict(start=5, end=13)]
        assert len(receipts) == 1


def test_workbench_division_does_not_require_chapter_analysis_tools():
    with workload('bench', provider_handler=stream_provider) as (client, _, receipts, launch):
        def get(path):
            return client.get(path).raise_for_status().json()['data']

        client.patch('/api/v1/llm/models/model', json=dict(
            capability_profile=dict(tool_results=False))).raise_for_status()
        _, task, read = submit(client, get, 'bench', 'bench')
        worker = launch()
        path = '/api/v1/film/tasks/' + task
        wait_for(worker, lambda: get(path + '/status')['status'] in {'succeeded', 'failed'})
        result = get(path + '/result')
        assert result['status'] == 'succeeded', result['error']
        assert get(read)['result'] == result['result']
        assert len(receipts) == 1 and not receipts[0]['request'].get('tools')


def test_workbench_rechecks_chapter_access_before_sending():
    with workload('bench', provider_handler=stream_provider) as (client, _, receipts, launch):
        client.post(CHAPTER.rsplit('/', 1)[0], json=dict(
            id='later', project_id='project', index=2, title='章节', raw_text=SOURCE,
        )).raise_for_status()
        chapter = DIRECTING.rsplit('/', 1)[0] + '/later'
        version = client.get(chapter).raise_for_status().json()['data']['source_version']
        response = client.post(chapter + '/division/tasks', json=dict(source_version=version, request_id='test'))
        task = response.raise_for_status().json()['data']['task_id']
        worker = launch(interrupt='withdraw-later')
        path = '/api/v1/film/tasks/' + task
        wait_for(worker, lambda: client.get(path + '/status').json()['data']['status'] in {'succeeded', 'failed'})
        result = client.get(path + '/result').raise_for_status().json()['data']
        assert result['status'] == 'failed' and not receipts


def test_workbench_repairs_missing_tail_on_last_request():
    result, opened, receipts = measure('bench-gap', tight=True)
    assert result['status'] == 'succeeded'
    assert [row['excerpt'] for row in opened['result']['scenes']] == ['前厅点灯。', '次日，后院下雨。']
    assert [json.loads(row['request']['messages'][-1]['content'])['script_text']
            for row in receipts] == [SOURCE, '次日，后院下雨。']
    assert result['usage']['plan']['corrections'] == 1

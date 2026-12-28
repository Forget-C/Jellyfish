"""已保存画布单独检查，报告按原修订重开，定位无新增请求。"""
import json
from threading import Event

import pytest

from .controlled import BACKEND, CHAPTER, wait_for
from .storyboard_receipts import storyboard_workload
from .shooting_baseline import DIRECTING, stream_provider
from .test_workbench_storyboard import SOURCE


@pytest.mark.parametrize('edit', [False, True])
def test_saved_check(edit):
    repairing, release = Event(), Event()
    assert not (BACKEND / '.env').exists()
    checks = []

    def answer(request):
        inputs = json.loads(next(m['content'] for m in reversed(request['messages']) if m['role'] == 'user'))
        if inputs.get('saved_canvas_check'):
            if 'repair_targets' in inputs:
                if edit:
                    repairing.set()
                    assert release.wait(15)
                return json.dumps(dict(edits=[{**inputs['repair_targets'][0], 'text': '固定机位'}]))
            if 'recheck_shot_ids' in inputs:
                return json.dumps(dict(issues=[]))
            checks.append(inputs)
            shot = next(item for item in inputs['storyboard_draft']['cards'] if item['type'] == 'direction.shot')
            target = dict(shot_id='conversation', design_id=shot['id'], field_id='narrative_role')
            return json.dumps(dict(issues=[dict(kind='conflict', shot_ids=['conversation'],
                                               requirements='绕行越轴', suggestion='固定机位', repair_targets=[target])]))
        if 'storyboard_draft' in inputs:
            return json.dumps(dict(issues=[]))
        role = dict(state='proposal', text='低机位绕行', excerpt=SOURCE)
        return json.dumps(dict(shots=[dict(id='conversation', excerpt=SOURCE, narrative_role=role)]))

    with storyboard_workload(answer, provider_handler=stream_provider) as (client, _, receipts, launch):
        def get(path):
            return client.get(path).raise_for_status().json()['data']

        def post(path, **body):
            return client.post(path, json=body).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=SOURCE, expected_basis_version=get(CHAPTER)['basis_version'])).raise_for_status()
        scene = post(DIRECTING + '/sequences', title='店内', position=0, source_version=get(DIRECTING)['source_version'],
                     span=dict(start=0, end=len(SOURCE)))
        path = DIRECTING + '/sequences/' + scene['id']
        tasks = path + '/storyboards'
        empty = post(path + '/canvases', name='手动画布')
        missing = client.post(path + '/canvases/' + empty['id'] + '/continuity-check/tasks',
                              json=dict(request_id='missing', expected_revision=empty['revision']))
        assert missing.status_code == 422 and '已保存' in missing.text and not receipts, missing.text
        created = post(tasks, request_id='create', name='分镜', text_model_id='model',
                       pending_modality='video', basis_token=get(tasks + '/basis')['token'], interactive=True)
        worker = launch()

        def completed(task):
            return get(tasks + '/' + task)['status'] in ('succeeded', 'failed')

        wait_for(worker, lambda: completed(created['task_id']))
        canvas = '/api/v1/studio/generation-canvases/' + created['canvas_id'] + '?project_id=project'
        saved = get(canvas)
        check = path + '/canvases/' + created['canvas_id'] + '/continuity-check'
        before = len(receipts)
        command = dict(request_id='check', expected_revision=saved['revision'])
        task = post(check + '/tasks', **command)['task_id']
        assert post(check + '/tasks', **command)['task_id'] == task
        wait_for(worker, lambda: completed(task))
        report = get(check)
        assert report['review_state'] == 'conflict', report.get('error')
        assert report['candidate']['base_revision'] == saved['revision']
        assert checks[0]['script_text'] == SOURCE
        assert get(check)['review']['issues'][0]['shot_ids'] == ['conversation']
        diff = post(tasks + '/' + task + '/diff', expected_revision=saved['revision'])
        assert not diff['continuity_review']['stale']
        assert get(canvas) == saved
        assert len(receipts) == before + 1
        result = get('/api/v1/film/tasks/' + task + '/result')
        assert result['usage']['plan']['requests'] == 1
        proof = diff['continuity_review']
        choice = dict(conflict_id=proof['conflicts'][0]['id'], review_token=proof['token'],
                      expected_revision=saved['revision'])
        repair = post(tasks + '/' + task + '/retry', request_id='repair', targeted_repair=choice)['task_id']
        if edit:
            assert repairing.wait(15)
            try:
                document = saved['document']
                shot = next(card for card in document['cards'] if card['type'] == 'direction.shot')
                source = dict(canvas_id=created['canvas_id'], card_id=document['fixed_source']['card_id'],
                              port_id='text', position=0)
                reference = dict(id='manual', kind='reference', source=source)
                shot['narrative_role'].update(authorship='user', text='手改高机位',
                                              document=dict(segments=[reference]))
                client.put(canvas, json=dict(request_id='edit', expected_revision=saved['revision'],
                                             document=document)).raise_for_status()
                latest = get(canvas)
                changed = next(card for card in latest['document']['cards'] if card['id'] == shot['id'])
                assert changed['narrative_role']['document']['segments'] == [reference]
            finally:
                release.set()
        wait_for(worker, lambda: completed(repair))
        detail = tasks + '/' + repair
        if edit:
            assert get(detail)['review_state'] == 'stale', get(detail).get('error')
            preview = post(detail + '/diff', expected_revision=latest['revision'])
            rejected = client.post(detail + '/apply', json=dict(expected_revision=latest['revision'],
                                   review_token=preview['continuity_review']['token']))
            assert rejected.status_code == 409 and get(canvas) == latest
            return
        assert get(detail)['review_state'] == 'passed', get(detail).get('error')
        assert get(canvas) == saved
        preview = post(detail + '/diff', expected_revision=saved['revision'])
        assert len(preview['modified']) == 1
        post(detail + '/apply', expected_revision=saved['revision'], review_token=preview['continuity_review']['token'])
        shot = next(card for card in get(canvas)['document']['cards'] if card['type'] == 'direction.shot')
        assert shot['narrative_role']['text'] == '固定机位'
        result = get('/api/v1/film/tasks/' + repair + '/result')
        assert result['usage']['plan']['requests'] == len(receipts) - before == 3

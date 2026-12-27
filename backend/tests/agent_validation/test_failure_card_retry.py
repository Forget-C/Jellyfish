"""失败原卡的意见、关联修复和明确重做。"""
import json
from uuid import uuid4

import pytest

from .controlled import BACKEND, CHAPTER, provider, wait_for, workload
from .shooting_baseline import DIRECTING
from .test_shooting_card_baseline import SOURCE, data


def stream(content):
    return [(dict(role='assistant', content=json.dumps(content, ensure_ascii=False)), 'stop')], 'chunks'


def failure_responses(redo):
    shot = dict(id='conversation', excerpt=SOURCE, designs=[dict(
        id='blocking', topic='blocking', object_id='brothers',
        fields=dict(position=dict(state='proposal', text='保持原地交谈。')))])
    draft = dict(missed_objects=[dict(id='brothers', kind='character', name='兄弟', excerpt='兄弟')], shots=[shot])
    fixed = dict(draft, shots=[dict(shot, object_ids=['brothers'])])
    intent = dict(intent='expand', retry='regenerate') if redo else dict(intent='revise')
    return [stream(draft), stream('保留问题'),
               (json.dumps(dict(intent='revise', retry='regenerate') if redo else dict(intent='revise')), 'stop'),
               (json.dumps(intent), 'stop'),
               stream(fixed), stream(dict(issues=[]))]


@pytest.mark.parametrize('redo', [False, True, 'unknown', 'pending'])
def test_failure_card_retry(redo):
    assert not (BACKEND / '.env').exists()
    pending = redo == 'pending'
    if pending:
        redo = False
    answers = failure_responses(redo)
    if pending:
        def tool(name, **args):
            call = dict(index=0, type='function', id=name, function=dict(name=name, arguments=json.dumps(args)))
            return [(dict(role='assistant', tool_calls=[call]), 'tool_calls')], 'chunks'

        answers[-1:] = [
            stream(dict(issues=[dict(kind='conflict', shot_ids=['conversation'], requirements='交谈站位矛盾',
                        suggestion='确认两人站位', repair_targets=[dict(shot_id='conversation', field_id='narrative_role')])])),
            tool('read_storyboard_issue', issue=0),
            tool('ask_storyboard_question', issue=0, question='两人要坐下交谈吗？', suggestion='两人面对面坐在桌旁。'),
            (json.dumps(dict(intent='answer', reply='坐下便于交谈。')), 'stop')]
    if redo == 'unknown':
        answers = [('', 'unknown'), ('', 'unknown')]
    with workload(iter(answers), provider_handler=provider) as (client, _, receipts, launch):
        def get(path):
            return data(client.get(path))

        data(client.patch(CHAPTER, json=dict(raw_text=SOURCE, expected_basis_version=get(CHAPTER)['basis_version'])))
        scene = data(client.post(DIRECTING + '/sequences', json=dict(
            title='店内', position=0, source_version=get(DIRECTING)['source_version'], span=dict(start=0, end=len(SOURCE)))))
        tasks = DIRECTING + '/sequences/' + scene['id'] + '/storyboards'
        command = dict(request_id='interactive', name='店内分镜', text_model_id='model',
                       pending_modality='video', basis_token=get(tasks + '/basis')['token'], interactive=True)
        task = data(client.post(tasks, json=command))['task_id']
        detail = tasks + '/' + task
        chat = '/api/v1/studio/chat/sessions/storyboard/' + task
        worker = launch()
        wait_for(worker, lambda: get(detail)['status'] in ('failed', 'succeeded'))
        failure = get(chat + '/snapshot')['history']['failure']
        if redo == 'unknown':
            assert len(receipts) == 1
            token = get(detail + '/retry/basis')['basis']['token']
            for regenerate in (True, False):
                retry = dict(request_id=str(uuid4()), regenerate=regenerate, basis_token=token)
                response = client.post(detail + '/retry', json=retry)
                assert response.status_code == 409 and '重复' in response.text, response.text
            assert len(receipts) == 1
            assert data(client.post(tasks, json=command))["task_id"] == task
            fresh = dict(command, request_id=str(uuid4()), basis_token=get(tasks + "/basis")["token"])
            response = client.post(tasks, json=fresh)
            assert response.status_code == 409 and "重复" in response.text, response.text
            assert len(receipts) == 1
            approved = dict(retry, accept_duplicate_for_task_id=task)
            assert client.post(detail + '/retry', json=dict(approved, accept_duplicate_for_task_id='other')).status_code == 409
            child = data(client.post(detail + '/retry', json=approved))['task_id']
            assert data(client.post(detail + '/retry', json=approved))['task_id'] == child
            assert client.post(detail + '/retry', json=retry).status_code == 409
            assert client.post(detail + '/retry', json=dict(approved, request_id=str(uuid4()))).status_code == 409
            target = tasks + '/' + child
            wait_for(worker, lambda: get(target)['status'] == 'failed')
            assert get('/api/v1/film/tasks/' + child + '/result')['usage']['plan']['requests'] == 2
            second = dict(request_id=str(uuid4()), accept_duplicate_for_task_id=child,
                          basis_token=get(target + '/retry/basis')['basis']['token'])
            assert client.post(target + '/retry', json=second).status_code == 409
            assert len(receipts) == 2 and get(detail)['status'] == 'failed'
            return
        assert failure['draft_retained'], failure
        basis = get(detail + '/retry/basis')
        assert basis['local_correction'], basis
        answer = dict(question_id=task, draft_revision=basis['basis']['token'], feedback_id=str(uuid4()),
                      action='opinion', opinion='请立即修复，仅补齐兄弟出镜关联。')
        path = chat + '/turns/' + task + '/answer'
        advice = dict(answer, feedback_id=str(uuid4()), opinion='能否只补齐兄弟出镜关联？先不要修改。')
        if redo:
            advice['opinion'] = '仅补齐兄弟出镜关联。'
        assert data(client.post(path, json=advice))['turn_id'] == task
        assert '请说明' in get(chat + '/snapshot')['history']['messages'][-1]['text']
        assert get(detail + '/retry/basis') == basis
        assert len(receipts) == 3
        if redo:
            answer['opinion'] = '我要独立重新生成整份分镜。'
        # 同意修改或受理关联任务后关闭连接，不消费包含任务号和游标的响应体。
        with client.stream('POST', path, json=answer) as response:
            assert response.is_success and not response.is_stream_consumed
        receipt = data(client.post(path, json=answer))
        child = receipt['turn_id']
        if redo:
            assert child == task
            assert get(chat + '/snapshot')['history']['failed_suggestion'] == 'regenerate'
            assert len(receipts) == 4
            retry = dict(request_id=str(uuid4()), regenerate=True)
            assert client.post(detail + '/retry', json=retry).status_code == 409
            retry['basis_token'] = basis['basis']['token']
            child = data(client.post(detail + '/retry', json=retry))['task_id']
            assert data(client.post(detail + '/retry', json=retry))['task_id'] == child
        assert child != task, receipt
        target = tasks + '/' + child
        if pending:
            session = '/api/v1/studio/chat/sessions/storyboard/' + child
            snapshot = session + '/snapshot'
            wait_for(worker, lambda: get(snapshot)['history']['pending_question'] or get(target)['status'] in ('failed', 'succeeded'))
            question = get(snapshot)['history']['pending_question']
            assert question, get(target)
            opinion = dict(advice, question_id=question['id'], draft_revision=question['draft_revision'],
                           feedback_id=str(uuid4()), opinion='为什么要坐下？')
            url = session + '/turns/' + child + '/answer'
            response = data(client.post(url, json=opinion))
            assert data(client.post(url, json=opinion)) == response
            history = get(snapshot)['history']
            assert history['pending_question'] == question and '坐下便于交谈' in history['messages'][-1]['text']
            assert get('/api/v1/film/tasks/' + child + '/result')['usage']['plan']['requests'] == 7
            assert len(receipts) == 9 and get(detail)['status'] == 'failed'
            return
        wait_for(worker, lambda: get(target)['status'] in ('failed', 'succeeded'))
        assert data(client.post(path, json=answer)) == receipt
        assert get(detail)['status'] == 'failed'
        assert get(chat + '/snapshot')['history']['failure'] == failure
        result = get(target)
        assert result['status'] == 'succeeded' and result['review_state'] == 'passed', result
        assert result['retry_of_task_id'] == task
        usage = get('/api/v1/film/tasks/' + child + '/result')['usage']
        print(task, answer['feedback_id'], child, len(receipts), usage['plan'])
        assert len(receipts) == 6
        inputs = json.loads(receipts[4]['request']['messages'][-1]['content'])
        if redo:
            assert 'structure_resume' not in inputs
        else:
            assert inputs['structure_resume']['correction_notes'] == answer['opinion']
            assert inputs['structure_resume']['draft']['shots'][0]['id'] == 'conversation'
        assert usage['plan']['requests'] == (2 if redo else 4)

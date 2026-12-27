"""工作台原卡直接解释。只用公开回执组装意见和重放。"""
import json
from time import monotonic
from uuid import uuid4

import pytest

from .controlled import BACKEND, CHAPTER, provider, wait_for, workload
from .shooting_baseline import DIRECTING, count_updates, rss, update_metrics

SOURCE = '兄弟在店中交谈'
OPINION = '为什么需要调整？'
REPLY = '核对交谈时的站位。'


def data(response):
    assert response.is_success, response.text
    return response.json()['data']


@pytest.mark.parametrize('failed', [True, False])
def test_card_explanation(failed):
    assert not (BACKEND / '.env').exists()
    with workload(failed, provider_handler=card_provider) as (client, database, receipts, launch):
        def get(path):
            return data(client.get(path))

        data(client.patch(CHAPTER, json=dict(raw_text=SOURCE, expected_basis_version=get(CHAPTER)['basis_version'])))
        scene = data(client.post(DIRECTING + '/sequences', json=dict(
            title='店内', position=0, source_version=get(DIRECTING)['source_version'], span=dict(start=0, end=len(SOURCE)))))
        tasks = DIRECTING + '/sequences/' + scene['id'] + '/storyboards'
        command = dict(request_id='interactive-question', name='店内分镜', text_model_id='model',
                       pending_modality='video', basis_token=get(tasks + '/basis')['token'], interactive=True)
        with count_updates(database) as db:
            check_card(client, get, tasks, command, launch, receipts, db, failed)


def check_card(client, get, tasks, command, launch, receipts, db, failed):
    started = monotonic()
    task = data(client.post(tasks, json=command))['task_id']
    detail = tasks + '/' + task
    chat = '/api/v1/studio/chat/sessions/storyboard/' + task
    worker = launch()
    wait_for(worker, lambda: get(detail)['status'] in ('failed', 'succeeded')
             or get(chat + '/snapshot')['history'].get('pending_question'))
    original = get(detail)
    history = get(chat + '/snapshot')['history']
    initial_metrics = update_metrics(db, task)
    if failed:
        assert original['status'] == 'failed'
        assert receipts[0]['http'] == 400
        question = task
        revision = get(detail + '/retry/basis')['basis']['token']
    else:
        card = history['pending_question']
        assert card['shot_ids'] == ['conversation']
        assert any(call['name'] == 'read_storyboard_issue' and call['state'] == 'completed'
                   for call in history['tool_calls'])
        assert any(message['role'] == 'tool' and SOURCE in message['content']
                   for row in receipts for message in row['request']['messages'])
        question, revision = card['id'], card['draft_revision']
    answer = dict(question_id=question, draft_revision=revision, feedback_id=str(uuid4()),
                  action='opinion', opinion=OPINION)
    path = chat + '/turns/' + task + '/answer'
    before = len(receipts)
    observed = monotonic()
    receipt = data(client.post(path, json=answer))
    reopened = get(chat + '/snapshot')['history']
    elapsed = monotonic() - observed
    assert data(client.post(path, json=answer)) == receipt
    assert len(receipts) == before + 1
    assert REPLY in [row['text'] for row in reopened['messages']]
    assert reopened.get('pending_question') == history.get('pending_question')
    assert get(detail)['status'] == original['status']
    sent = json.loads(receipts[-1]['request']['messages'][-1]['content'])
    assert sent['input'] == OPINION and receipts[-1]['http'] == 200
    if failed:
        assert sent['card']['reason'] == original['error']
    else:
        assert sent['card']['question'] == card['question']
    assert client.post(path, json=dict(answer, opinion='换个问题')).status_code == 409
    assert len(receipts) == before + 1
    print('metrics', initial_metrics, update_metrics(db, task),
          [len(json.dumps(row['request'], ensure_ascii=False).encode()) for row in receipts],
          [sum(message['content'].count(SOURCE) for message in row['request']['messages'] if message.get('content'))
           for row in receipts])
    print('card', task, answer, before, observed-started, elapsed, rss(worker.pid), rss(launch.api_pid))


def card_provider(receipts, failed):
    """失败组拒绝分镜请求。待答组提供矛盾草案、复查诊断、补读和提问。"""
    def chunk(content):
        return [(dict(role='assistant', content=json.dumps(content, ensure_ascii=False)), 'stop')], 'chunks'

    def tool(name, **args):
        call = dict(index=0, type='function', id=name, function=dict(name=name, arguments=json.dumps(args)))
        return [(dict(role='assistant', tool_calls=[call]), 'tool_calls')], 'chunks'

    draft = dict(shots=[dict(id='conversation', excerpt=SOURCE,
                             narrative_role=dict(state='proposal', text='两人同时坐下和站立。'))])
    report = dict(issues=[dict(kind='conflict', shot_ids=['conversation'], requirements='交谈站位矛盾',
                               suggestion='确认两人站位', repair_targets=[dict(shot_id='conversation', field_id='narrative_role')])])
    answers = [('', 400)] if failed else [
        chunk(draft), chunk(report), tool('read_storyboard_issue', issue=0),
        tool('ask_storyboard_question', issue=0, question='两人要坐下交谈吗？', suggestion='两人面对面坐在桌旁。')]
    answers.append((json.dumps(dict(intent='answer', reply=REPLY)), 'stop'))
    return provider(receipts, iter(answers))

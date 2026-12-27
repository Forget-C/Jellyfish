"""工作台原卡直接解释。只用公开回执组装意见和重放。"""
from concurrent.futures import ThreadPoolExecutor
from functools import partial
import json
from threading import Event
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


@pytest.mark.parametrize('failed', [True, False, 'concurrent', 'unknown'])
def test_card_explanation(failed):
    assert not (BACKEND / '.env').exists()
    gate = (Event(), Event()) if failed == 'concurrent' else None
    with workload(failed, provider_handler=partial(card_provider, gate=gate)) as (client, database, receipts, launch):
        def get(path):
            return data(client.get(path))

        data(client.patch(CHAPTER, json=dict(raw_text=SOURCE, expected_basis_version=get(CHAPTER)['basis_version'])))
        scene = data(client.post(DIRECTING + '/sequences', json=dict(
            title='店内', position=0, source_version=get(DIRECTING)['source_version'], span=dict(start=0, end=len(SOURCE)))))
        tasks = DIRECTING + '/sequences/' + scene['id'] + '/storyboards'
        command = dict(request_id='interactive-question', name='店内分镜', text_model_id='model',
                       pending_modality='video', basis_token=get(tasks + '/basis')['token'], interactive=True)
        with count_updates(database) as db:
            check_card(client, get, tasks, command, launch, receipts, db, failed, gate)


def check_card(client, get, tasks, command, launch, receipts, db, failed, gate):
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
    if gate:
        with ThreadPoolExecutor(1) as pool:
            first = pool.submit(client.post, path, json=answer)
            try:
                assert gate[0].wait(5), first.result().text
                duplicate = client.post(path, json=answer)
            finally:
                gate[1].set()
            receipt = data(first.result())
            assert duplicate.status_code == 409
    else:
        receipt = data(client.post(path, json=answer))
    reopened = get(chat + '/snapshot')['history']
    elapsed = monotonic() - observed
    assert data(client.post(path, json=answer)) == receipt
    assert len(receipts) == before + 1
    messages = [row['text'] for row in reopened['messages']]
    if failed == 'unknown':
        assert '未确认' in messages[-1] and '未发起重试' in messages[-1]
    else:
        assert REPLY in messages
    assert reopened.get('pending_question') == history.get('pending_question')
    assert get(detail)['status'] == original['status']
    sent = json.loads(receipts[-1]['request']['messages'][-1]['content'])
    assert sent['input'] == OPINION
    assert receipts[-1].get('http') == (None if failed == 'unknown' else 200)
    if failed:
        assert sent['card']['reason'] == original['error']
        assert reopened['failure'] == history['failure']
        assert get(detail + '/retry/basis')['basis']['token'] == revision
        assert receipt['turn_id'] == task
    else:
        assert sent['card']['question'] == card['question']
    assert client.post(path, json=dict(answer, opinion='换个问题')).status_code == 409
    assert len(receipts) == before + 1
    print('metrics', initial_metrics, update_metrics(db, task),
          [len(json.dumps(row['request'], ensure_ascii=False).encode()) for row in receipts],
          [sum(message['content'].count(SOURCE) for message in row['request']['messages'] if message.get('content'))
           for row in receipts])
    if failed:
        # 仅补充计量样本。业务结果、重放及原卡状态以上方公开重读为准。
        progress = json.loads(db.execute('SELECT execution_progress FROM tasks WHERE id=?', (task,)).fetchone()[0])
        state = progress.get('failure_feedback', {}).get(answer['feedback_id'], {})
        print('metering', [(call['status'], call['settled'], call['reserved'])
                           for call in state.get('calls', {}).values()])
    print('card', task, answer, before, observed-started, elapsed, rss(worker.pid), rss(launch.api_pid))


def card_provider(receipts, failed, *, gate, follow_up=False, continuation=None, second_shot=None, usage=None):
    """失败组拒绝分镜请求。待答组提供矛盾草案、复查诊断、补读和提问。"""
    def chunk(content):
        return [(dict(role='assistant', content=json.dumps(content, ensure_ascii=False)), 'stop')], 'chunks'

    def tool(name, **args):
        call = dict(index=0, type='function', id=name, function=dict(name=name, arguments=json.dumps(args)))
        return [(dict(role='assistant', tool_calls=[call]), 'tool_calls')], 'chunks'

    draft = dict(shots=[dict(id='conversation', excerpt=SOURCE,
                             narrative_role=dict(state='proposal', text='两人同时坐下和站立。'))])
    if second_shot:
        draft['shots'][0]['excerpt'] = SOURCE.removesuffix(second_shot)
        draft['shots'].append(dict(id='reaction', excerpt=second_shot))
    report = dict(issues=[dict(kind='conflict', shot_ids=['conversation'], requirements='交谈站位矛盾',
                               suggestion='确认两人站位', repair_targets=[dict(shot_id='conversation', field_id='narrative_role')])])
    answers = [('', 400)] if failed else [
        chunk(draft), chunk(report), tool('read_storyboard_issue', issue=0),
        tool('ask_storyboard_question', issue=0, question='两人要坐下交谈吗？', suggestion='两人面对面坐在桌旁。')]
    if continuation:
        return provider(receipts, iter(answers + continuation), usage=usage)
    if follow_up:
        # 待答期间让重启的 Worker 处理另一入口无需提问的独立任务。
        answers.extend([chunk(dict(shots=[dict(id='clean', excerpt=SOURCE)])), chunk(dict(issues=[]))])
        return provider(receipts, iter(answers))
    reply = json.dumps(dict(intent='answer', reply=REPLY))
    if gate:
        def wait_for_duplicate(request):
            gate[0].set()
            assert gate[1].wait(10)
            return reply

        answers.append((wait_for_duplicate, 'stop'))
    answers.append(('', 'unknown') if failed == 'unknown' else (reply, 'stop'))
    return provider(receipts, iter(answers))

"""从工作台原确认卡提交意见，按同一任务重读修正和复查。"""
from functools import partial
import json
from uuid import uuid4

import pytest

from tests.simplification_baseline import stop
from .controlled import BACKEND, CHAPTER, wait_for, workload
from .test_shooting_card_baseline import SOURCE, card_provider, data
from .test_storyboard_wait import workbench_run


def revision_responses(corrected, conflict):
    tool = dict(index=0, type='function', id='repair', function=dict(
        name='repair_storyboard_issue', arguments=json.dumps(dict(issue=0, approach=corrected))))

    def chunk(content):
        return [(dict(role='assistant', content=json.dumps(content, ensure_ascii=False)), 'stop')], 'chunks'

    new_issue = dict(kind='conflict', shot_ids=['conversation'], requirements='窗帘遮挡人物', suggestion='移开窗帘')
    return [
        (json.dumps(dict(intent='revise', retry='regenerate')), 'stop'),
        (json.dumps(dict(intent='revise')), 'stop'),
        ([(dict(role='assistant', tool_calls=[tool]), 'tool_calls')], 'chunks'),
        chunk(dict(edits=[dict(shot_id='conversation', field_id='narrative_role', text=corrected)])),
        chunk(dict(issues=[new_issue] if conflict else [])), chunk('已处理分镜。'),
    ]


@pytest.mark.parametrize('conflict', [False, True])
def test_revision_from_original_card(conflict):
    assert not (BACKEND / '.env').exists()
    corrected = '两人靠窗站立交谈。'
    opinion = '请让' + corrected
    handler = partial(card_provider, gate=None, continuation=revision_responses(corrected, conflict))
    with workload(False, provider_handler=handler) as (client, _, receipts, launch):
        data(client.patch(CHAPTER, json=dict(raw_text=SOURCE, expected_basis_version=data(client.get(CHAPTER))['basis_version'])))
        task, read, path = workbench_run(client)
        worker = launch()
        wait_for(worker, lambda: read()[1].get('pending_question'))
        stop(worker)
        status, history = read()
        card = history['pending_question']
        command = dict(feedback_id=str(uuid4()), question_id=card['id'], draft_revision=card['draft_revision'],
                       action='opinion', opinion=opinion)
        data(client.post(path, json=dict(command, feedback_id=str(uuid4()), opinion='整场重做')))
        assert read()[0] == status and read()[1]['pending_question'] == card
        # 同意修改或受理关联任务后关闭连接，不消费包含任务号和游标的响应体。
        with client.stream('POST', path, json=command) as response:
            assert response.is_success and not response.is_stream_consumed
        receipt = data(client.post(path, json=command))
        assert receipt['turn_id'] == task
        queued, answered = read()
        assert queued == 'queued' and not answered.get('pending_question')
        assert answered['messages'][-1]['answered_question'] == card
        assert opinion in answered['messages'][-1]['text']
        assert len(receipts) == 6
        worker = launch()
        wait_for(worker, lambda: read()[0] in ('succeeded', 'failed') or read()[1].get('pending_question'))
        result = data(client.get('/api/v1/film/tasks/' + task + '/result'))
        assert read()[0] == 'succeeded', result.get('error')
        print(task, command['feedback_id'], len(receipts))
        assert result['result']['review_state'] == ('conflict' if conflict else 'passed')
        shot, = result['result']['review_draft']['shots']
        assert shot['excerpt'] == SOURCE
        assert shot['narrative_role']['text'] == ('两人同时坐下和站立。' if conflict else corrected)
        if conflict:
            assert '交谈站位矛盾' in json.dumps(result['result'], ensure_ascii=False)
            assert '窗帘遮挡人物' in receipts[-1]['request']['messages'][-1]['content']
        assert data(client.get(CHAPTER))['raw_text'] == SOURCE
        assert data(client.post(path, json=command)) == receipt
        assert len(receipts) == result['usage']['plan']['requests'] == 10
        sent = [json.dumps(row['request'], ensure_ascii=False) for row in receipts]
        assert opinion in sent[5] and opinion in sent[6] and corrected in sent[8]

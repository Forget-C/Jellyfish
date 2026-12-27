"""扩大调整须以当前可行的具体方案重新确认。"""
from functools import partial
import json
from uuid import uuid4

import pytest

from tests.simplification_baseline import stop
from .controlled import BACKEND, CHAPTER, wait_for
from .storyboard_receipts import storyboard_workload
from .test_shooting_card_baseline import SOURCE, card_provider, data
from .test_storyboard_wait import workbench_run


@pytest.mark.parametrize('action', ['reject', 'agree'])
def test_model_change_needs_current_confirmation(action):
    assert not (BACKEND / '.env').exists()
    changes = [
        ('请连镜头二也调整', dict(kind='change_shooting', shot_ids=['conversation', 'missing'], direction='俯拍')),
        ('整场重做', None),
        ('改为俯拍', dict(kind='change_shooting', shot_ids=['conversation'], direction='俯拍')),
        ('换成 viduq2-pro', dict(kind='change_model', shot_ids=['conversation'], model_id='target')),
    ]
    answers = [(json.dumps(dict(intent='expand', change=change)), 'stop') for _, change in changes]
    handler = partial(card_provider, gate=None, continuation=answers)
    with storyboard_workload(False, provider_handler=handler) as (client, _, receipts, launch):
        modes = {mode: dict(ratios=['16:9'], duration_by_resolution={'720p': [5]})
                 for mode in ('text_to_video', 'first_frame', 'first_last_frames')}
        data(client.post('/api/v1/llm/models', json=dict(id='target', name='viduq2-pro', category='video',
            provider_id='video', capability_profile=dict(video_modes=modes))))
        data(client.patch(CHAPTER, json=dict(raw_text=SOURCE, expected_basis_version=data(client.get(CHAPTER))['basis_version'])))
        task, read, path = workbench_run(client)
        worker = launch()
        wait_for(worker, lambda: read()[1].get('pending_question'))
        stop(worker)
        status, history = read()
        card = history['pending_question']
        result = '/api/v1/film/tasks/' + task + '/result'
        draft = data(client.get(result))['result']
        for count, (text, _) in enumerate(changes, 5):
            request = dict(question_id=card['id'], draft_revision=card['draft_revision'])
            command = dict(request, feedback_id=str(uuid4()), action='opinion', opinion=text)
            receipt = data(client.post(path, json=command))
            assert data(client.post(path, json=command)) == receipt
            current, reopened = read()
            after = data(client.get(result))
            assert current == status and after['result'] == draft
            assert len(receipts) == count == after['usage']['plan']['requests']
            pending = reopened['pending_question']
            if count < 7:
                assert pending == card and '无法核实' in reopened['messages'][-1]['text']
                continue
            assert pending['id'] != card['id'] and pending['impact'] == '镜头 1'
            assert ('俯拍' if count == 7 else 'viduq2-pro') in pending['suggestion']
            assert client.post(path, json=dict(request, action='agree')).status_code == 409
            card = pending
        choice = dict(question_id=card['id'], draft_revision=card['draft_revision'])
        client.patch('/api/v1/llm/models/target', json=dict(name='viduq2')).raise_for_status()
        assert client.post(path, json=dict(choice, action='agree')).status_code == 409
        assert read()[1]['pending_question'] == card
        if action == 'agree':
            client.patch('/api/v1/llm/models/target', json=dict(name='viduq2-pro')).raise_for_status()
        decision = dict(choice, action=action)
        receipt = data(client.post(path, json=decision))
        assert data(client.post(path, json=decision)) == receipt
        assert read()[1]['messages'][-1]['answered_question'] == card
        assert len(receipts) == 8
        if action == 'agree':
            client.patch('/api/v1/llm/models/target', json=dict(name='viduq2')).raise_for_status()
            worker = launch()
            wait_for(worker, lambda: read()[0] in ('failed', 'succeeded'))
            final = data(client.get(result))
            assert final['result']['unresolved_replan']
            assert '视频模型或能力已变化' in final['result']['decision_reason']
            assert final['result']['review_draft'] == draft['review_draft']
            assert len(receipts) == final['usage']['plan']['requests'] == 8


def test_rejected_merge_requires_a_different_proposal():
    def ask(ident, change):
        args = dict(issue=0, question='再核对一次？', suggestion='换个处理方式', change=change)
        call = dict(index=0, type='function', id=ident,
                    function=dict(name='ask_storyboard_question', arguments=json.dumps(args)))
        return [(dict(role='assistant', tool_calls=[call]), 'tool_calls')], 'chunks'

    assert not (BACKEND / '.env').exists()
    merge = dict(kind='merge', shot_ids=['conversation', 'reaction'], excerpts=[SOURCE])
    answers = [(json.dumps(dict(intent='expand', change=merge)), 'stop'),
               ask('repeat', dict(merge, shot_ids=['reaction', 'conversation'])),
               ask('different', dict(kind='retime', shot_ids=['conversation'], seconds=[5]))]
    handler = partial(card_provider, gate=None, continuation=answers, second_shot='交谈')
    with storyboard_workload(False, provider_handler=handler) as (client, _, receipts, launch):
        data(client.patch(CHAPTER, json=dict(raw_text=SOURCE, expected_basis_version=data(client.get(CHAPTER))['basis_version'])))
        task, read, path = workbench_run(client)
        worker = launch()
        wait_for(worker, lambda: read()[1].get('pending_question'))
        stop(worker)
        original = read()[1]['pending_question']
        assert original['shot_ids'] == ['conversation']
        opinion = dict(question_id=original['id'], draft_revision=original['draft_revision'],
                       feedback_id=str(uuid4()), action='opinion', opinion='合并两镜')
        data(client.post(path, json=opinion))
        expanded = read()[1]['pending_question']
        assert expanded['impact'] == '镜头 1、镜头 2' and '合并' in expanded['suggestion']
        reject = dict(question_id=expanded['id'], draft_revision=expanded['draft_revision'], action='reject')
        receipt = data(client.post(path, json=reject))
        assert len(receipts) == 5
        worker = launch()
        wait_for(worker, lambda: read()[0] in ('failed', 'succeeded') or read()[1].get('pending_question'))
        _, history = read()
        pending = history['pending_question']
        assert pending['shot_ids'] == ['conversation'] and '5 秒' in pending['suggestion']
        assert any(row.get('answered_question') == expanded and '拒绝建议' in row['text'] for row in history['messages'])
        assert data(client.post(path, json=reject)) == receipt
        assert read()[1]['pending_question'] == pending
        final = data(client.get('/api/v1/film/tasks/' + task + '/result'))
        assert len(final['result']['review_draft']['shots']) == 2
        assert len(receipts) == final['usage']['plan']['requests'] == 7

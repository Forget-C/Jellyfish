"""独立运行。以画布回读和回环实收核对预演、复核、签发及执行。"""
import json

import pytest

from tests.chat_events import canvas_chat_action_url, canvas_chat_url, observe_canvas_turn, wait_for_chat_event
from tests.tool_tracing import canvas_client, configure_model, setup  # pylint: disable=unused-import
from tests.test_generation_canvas_api import canvas_file_store  # pylint: disable=unused-import


def call(number, name, **arguments):
    return ([{'id': f'call_{number}', 'type': 'function', 'function': {
        'name': name, 'arguments': json.dumps(arguments)}}], 'tool_calls')


@pytest.mark.asyncio
@pytest.mark.parametrize('opinion', ['approve', 'manual'])
async def test_edit(canvas_client, setup, opinion):
    sdk, sink, receipts, replies, config = setup
    await configure_model(canvas_client, config)
    canvas = (await canvas_client.post('/canvases', json={'name': '镜头'})).json()['data']
    url = f"/canvases/{canvas['id']}"
    assistant = url + '/assistant'
    card = {'id': 'target', 'type': 'model.video', 'prompt': {'segments': [
        {'kind': 'text', 'id': 'first', 'text': '快速推近'}]}}
    draft = dict(canvas['document'], cards=[card])
    saved = await canvas_client.put(url, json={'request_id': 'initial', 'expected_revision': 0, 'document': draft})
    revision = saved.json()['data']['revision']
    assert (await canvas_client.patch(assistant + '/approval', json={'approval_mode': 'automatic'})).is_success
    context = dict(revision=revision, draft=draft, scope='selection', card_ids=['target'])
    change = dict(card_id='target', target=dict(kind='video_prompt_segment', segment_id='first'), text='缓慢推近')
    replies.extend([call(1, 'read_canvas'), call(2, 'preview_canvas_changes', groups=[
        dict(title='字段', changes=[dict(kind='edit_field', change=change)])]), ('准备了修改建议', 'stop'),
        (json.dumps(dict(decision=opinion, reason='核对幅度')), 'stop')])
    source = 'a' * 32
    turn = await observe_canvas_turn(canvas_client, assistant, json={
        'request_id': source, 'context': context, 'text': '把这张卡的推近放慢'})
    assert turn.detail['automatic_approval'] and turn.detail['proposal']['state'] == 'pending'
    assert (await canvas_client.get(url)).json()['data']['revision'] == revision
    response = await canvas_client.post(canvas_chat_action_url(assistant, '/proposals/' + source), json={
        'action': 'approve', 'approval_mode': 'automatic', 'expected_revision': revision})
    status = 'approved' if opinion == 'approve' else 'manual_required'
    assert response.json()['data']['automatic_review']['status'] == status
    _, _, suggestion, review = [r['request'] for r in receipts]
    assert suggestion['messages'][-1]['tool_call_id'] == 'call_2'
    assert not review.get('tools') and '缓慢推近' in review['messages'][-1]['content']
    actual = (await canvas_client.get(url)).json()['data']
    assert actual['document']['cards'][0]['prompt']['segments'][0]['text'] == (
        '缓慢推近' if opinion == 'approve' else '快速推近')
    sdk.force_flush()
    spans = sink.get_finished_spans()
    preview, = [s for s in spans if s.attributes.get('tool.name') == 'preview_canvas_changes']
    assert preview.attributes['tool.call.id'] == 'call_2'
    approval, = [s for s in spans if s.name == 'canvas.approval']
    assert approval.attributes['turn.id'] == source
    assert approval.attributes['approval.opinions'] == (opinion,)
    assert approval.attributes['approval.results'] == (status,)
    assert approval.attributes.get('approval.receipts', ()) == (('applied',) if opinion == 'approve' else ())
    assert any(s.parent and s.parent.span_id == approval.context.span_id
               and s.attributes.get('openinference.span.kind') == 'LLM' for s in spans)
    await followup(canvas_client, url, actual, setup, stop=opinion == 'manual')


async def followup(client, url, actual, setup, *, stop):
    sdk, sink, receipts, replies, _ = setup
    sink.clear()
    source = 'b' * 32
    session = canvas_chat_url(url)
    path = session + '/turns/' + source
    replies.append(call(3, 'ask_canvas_question', question='采用哪种情绪？', options=['紧张逼近', '保持疏离']))
    turn = await observe_canvas_turn(client, url, json={'request_id': source, 'text': '设置场景情绪'})
    question = turn.detail['question']
    reopened = (await client.get(session + '/snapshot')).json()['data']['history']
    assert reopened['pending_question']['id'] == question['id']
    tool, = reopened['pending_progress']['tool_calls']
    assert (tool['id'], tool['state']) == ('call_3', 'paused')
    assert len(receipts) == 5
    sdk.force_flush()
    ask, = [s for s in sink.get_finished_spans() if s.attributes.get('tool.call.id') == 'call_3']
    assert ask.attributes['tool.name'] == 'ask_canvas_question'
    body = {'question_id': question['id'], 'answer': '紧张逼近'}
    if stop:
        stopped = await client.post(path + '/stop/snapshot')
        assert stopped.json()['data']['turns'][-1]['stopped']
        assert not (await client.post(path + '/answer', json=body)).is_success
        assert len(receipts) == 5
    else:
        replies.append(('保留紧张逼近的镜头。', 'stop'))
        answer = await client.post(path + '/answer', json=body)
        assert answer.status_code == 202
        await wait_for_chat_event(client, session, source, 'turn.completed', after=answer.json()['data']['cursor'])
        assert (await client.post(path + '/answer', json=body)).json() == answer.json()
        assert len(receipts) == 6
        feedback = receipts[-1]['request']['messages'][-1]
        assert feedback['tool_call_id'] == 'call_3' and '紧张逼近' in feedback['content']
        sdk.force_flush()
        before, after = [s for s in sink.get_finished_spans() if s.attributes.get('turn.id') == source
                         and s.attributes.get('openinference.span.kind') == 'LLM']
        assert before.end_time <= ask.start_time <= ask.end_time <= after.start_time
    final = (await client.get(url)).json()['data']
    assert final['revision'] == actual['revision'] and final['document']['cards'] == actual['document']['cards']

"""独立验收画布委派，按回环实收区分主助手与创作子 Agent。"""
import json
from threading import Barrier

import pytest

from tests.model_tracing import setup  # pylint: disable=unused-import
from tests.test_generation_canvas_api import canvas_client, canvas_file_store  # pylint: disable=unused-import
from tests.tool_tracing import read, run_turn


def delegate(call_id, tasks):
    return ([{'id': call_id, 'type': 'function', 'function': {
        'name': 'delegate_canvas_tasks', 'arguments': json.dumps({'tasks': tasks})}}], 'tool_calls')


@pytest.mark.asyncio
@pytest.mark.parametrize('advice', ['建议淡入', '建议淡入 private-marker'])
async def test_specialist_advice(canvas_client, setup, advice):
    sdk, sink, receipts, replies, config = setup
    task = dict(id='design', role='storyboard-design', task='设计过渡', card_ids=['later'])
    replies.extend([read('call_1'), delegate('call_2', [task]), (advice, 'stop'), ('完成', 'stop')])
    events = await run_turn(canvas_client, config, request_id='a' * 32)
    _, dispatch, child, main = [r['request'] for r in receipts]
    assert dispatch['model'] == child['model'] == main['model']
    payload = json.loads(child['messages'][-1]['content'])
    assert len(payload['卡片']) == 1 and '稍后读取' in str(payload) and 'private-marker' not in str(payload)
    feedback = main['messages'][-1]
    assert feedback['tool_call_id'] == 'call_2' and advice in feedback['content']
    sdk.force_flush()
    spans = sink.get_finished_spans()
    tool, = [s for s in spans if s.attributes.get('tool.name') == 'delegate_canvas_tasks']
    agent, = [s for s in spans if s.name == 'canvas.specialist']
    assert agent.parent.span_id == tool.context.span_id
    assert agent.attributes['openinference.span.kind'] == 'AGENT'
    assert agent.attributes['specialist.role'] == task['role']
    assert agent.attributes['specialist.cards'] == 1
    models = [s for s in spans if s.attributes.get('openinference.span.kind') == 'LLM']
    assert models[-2].attributes['turn.id'] == models[-1].attributes['turn.id'] == events[-1]['turn_id']
    assert models[-2].parent.span_id == agent.context.span_id
    if 'private-marker' in advice:
        assert 'output.value' not in agent.attributes
    else:
        assert agent.attributes['output.value'] == advice
    assert json.loads(models[-1].attributes['input.value'])[-1]['tool_call_id'] == 'call_2'
    assert all('private-marker' not in s.to_json() for s in spans)


@pytest.mark.asyncio
async def test_parallel_and_reuse(canvas_client, setup):
    sdk, sink, receipts, replies, config = setup
    tasks = [
        dict(id='beat', role='storyboard-design', task='节奏'),
        dict(id='end', role='storyboard-design', task='结尾'),
        dict(id='review', role='footage-continuity-review', task='审看'),
        dict(id='next', role='storyboard-design', task='继续', depends_on=['review']),
    ]

    both_started = Barrier(2, timeout=5)

    def answer(request):
        both_started.wait()
        name = json.loads(request['messages'][-1]['content'])['任务']
        return '建议加快' if name == '节奏' else '建议淡出'

    replies.extend([read('call_1'), delegate('call_2', tasks), (answer, 'stop'), (answer, 'stop'),
                    delegate('call_3', tasks[:1]), ('完成', 'stop')])
    events = await run_turn(canvas_client, config)
    assert any(event['type'] == 'turn.completed' for event in events)
    _, _, first, second, again, final = [r['request']['messages'][-1] for r in receipts]
    assert {json.loads(item['content'])['任务'] for item in (first, second)} == {'节奏', '结尾'}
    batch = json.loads(again['content'])
    assert [item['status'] for item in batch] == ['completed', 'completed', 'failed', 'blocked']
    assert [item['result'] for item in batch[:2]] == ['建议加快', '建议淡出']
    assert json.loads(final['content']) == batch[:1]
    sdk.force_flush()
    spans = sink.get_finished_spans()
    assert all('turn.id' not in s.attributes for s in spans)
    tools = {s.attributes['tool.call.id']: s for s in spans if s.attributes.get('tool.name') == 'delegate_canvas_tasks'}
    assert tools['call_2'].attributes['specialist.outcomes'] == ('completed', 'completed', 'failed', 'blocked')
    assert tools['call_3'].attributes['specialist.outcomes'] == ('reused',)
    loads = [s for s in spans if s.attributes.get('skill.source') == 'delegated']
    assert {s.attributes['specialist.index'] for s in loads} == {0, 1}
    agents = [s for s in spans if s.name == 'canvas.specialist']
    assert all(s.parent.span_id == tools['call_2'].context.span_id for s in agents)
    assert sorted((s.attributes['specialist.index'], s.attributes['output.value']) for s in agents) == [
        (0, '建议加快'), (1, '建议淡出')]

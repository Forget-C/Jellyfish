"""独立运行，核对实际技能读取与回环模型的输入。"""
import json

import pytest

from app.services.generation_canvas.assistant_skills import skill_catalog
from tests.model_tracing import setup  # pylint: disable=unused-import
from tests.tool_tracing import run_turn
from tests.test_generation_canvas_api import canvas_client, canvas_file_store  # pylint: disable=unused-import


def loads(setup):
    sdk, sink, *_ = setup
    sdk.force_flush()
    return [s for s in sink.get_finished_spans() if 'skill.outcome' in s.attributes]


def test_direct(setup):
    skill = skill_catalog()['script-planning']
    body = skill.instructions()
    assert body
    span, = loads(setup)
    assert span.attributes['skill.id'] == skill.id
    assert span.attributes['skill.name'] == skill.name
    assert span.attributes['skill.version'] == skill.version
    assert span.attributes['skill.source'] == 'direct'
    assert span.attributes['skill.outcome'] == 'completed'
    assert span.end_time >= span.start_time
    assert body not in json.dumps(dict(span.attributes), ensure_ascii=False)


@pytest.mark.asyncio
async def test_preload(canvas_client, setup):
    _, _, receipts, replies, config = setup
    replies.append(('完成', 'stop'))
    await run_turn(canvas_client, config, '/shot-staging 先分析笔记')
    first, = receipts
    assert '[专业技能 shot-staging]' in json.dumps(first['request']['messages'], ensure_ascii=False)
    span, = loads(setup)
    assert span.attributes['skill.source'] == 'preload'
    assert span.attributes['skill.id'] == 'shot-staging'


def request(identifier, name, **args):
    return ([{'id': identifier, 'type': 'function', 'function': {
        'name': name, 'arguments': json.dumps(args)}}], 'tool_calls')


@pytest.mark.asyncio
async def test_tool(canvas_client, setup):
    _, _, receipts, replies, config = setup
    replies.extend([request(f'call_{index}', 'load_canvas_skill', skill_id=key)
                    for index, key in enumerate(['shot-staging', 'shot-staging', 'private-marker'])])
    replies.append(('完成', 'stop'))
    await run_turn(canvas_client, config)
    first, second, rejected = [r['request']['messages'][-1]['content'] for r in receipts[1:]]
    assert first == second and json.loads(first)['id'] == 'shot-staging'
    assert 'Unknown or unavailable' in rejected
    actual = loads(setup)
    assert [s.attributes.get('tool.call.id') for s in actual] == ['call_0', 'call_1', 'call_2']
    assert all(s.attributes['tool.name'] == 'load_canvas_skill' for s in actual)
    assert [s.attributes['skill.outcome'] for s in actual] == ['completed', 'completed', 'rejected']
    assert actual[0].attributes['skill.version'] == json.loads(first)['version']
    assert all(s.attributes['skill.duration_ms'] >= 0 for s in actual)
    assert all('private-marker' not in s.to_json() and 'instructions' not in s.to_json() for s in actual)


def test_unavailable(setup, tmp_path):
    from dataclasses import replace

    unavailable = replace(skill_catalog()['shot-staging'], path=tmp_path / 'private-marker')
    with pytest.raises(FileNotFoundError):
        unavailable.instructions()
    failed, = loads(setup)
    assert failed.attributes['skill.outcome'] == 'failed'
    assert 'private-marker' not in failed.to_json()
    assert failed.status.status_code.name == 'ERROR'


@pytest.mark.asyncio
async def test_delegation(canvas_client, setup):
    _, sink, receipts, replies, config = setup
    replies.extend([request('call_1', 'delegate_canvas_tasks', tasks=[
        {'id': 'specialist-1', 'role': 'storyboard-design', 'task': '规划镜头'},
    ]), ('专项建议', 'stop'), ('完成', 'stop')])
    events = await run_turn(canvas_client, config)
    assert '专项建议' in receipts[-1]['request']['messages'][-1]['content']
    assert [e['type'] for e in events if e['type'].startswith('skill.')] == ['skill.completed'] * 2
    skill_catalog()['shot-staging'].instructions()
    first, second, direct = loads(setup)
    parent, = [s for s in sink.get_finished_spans() if s.attributes.get('tool.call.id') == 'call_1']
    for span in (first, second):
        assert span.parent.span_id == parent.context.span_id
        assert span.attributes['skill.source'] == 'delegated'
        assert span.attributes['skill.role'] == 'storyboard-design'
    assert direct.attributes['skill.source'] == 'direct'
    assert 'skill.role' not in direct.attributes

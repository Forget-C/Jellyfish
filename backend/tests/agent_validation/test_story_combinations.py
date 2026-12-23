"""同一合成章、同一操作限额，仅改变受控响应的职责划分。"""
import json
import pytest

from app.core.story_relations import Endpoint
from app.services.story_facts.causes import Link, Occurrence, causes_of
from app.services.story_facts.periods import StoryTime
from app.services.story_facts.relations import chapter_relation
from .story_combinations import compare


def ownership(detail, participant):
    """仅解包冻结句式，端点类型来自人工核对，交业务契约裁定。"""
    left, right = detail.split('拥有')
    kinds = {participant: 'person'}
    return chapter_relation('owns', Endpoint(left, kinds.get(left, 'object')),
                            Endpoint(right, kinds.get(right, 'object')))


def causes(action, layer):
    """仅复核冻结的两种连接词，不推断自由文本中的因果。"""
    word = '随后' if '随后' in action else '导致'
    source, result = action.split(word)
    first = Occurrence(source, 'state', '短章', StoryTime(0, anchor='交接', layer=layer))
    last = Occurrence(result, 'event', '短章', StoryTime(1, anchor='交接', layer=layer))
    link = Link((first,), last, {'随后': 'before', '导致': 'cause'}[word])
    return causes_of(last, [link])



@pytest.mark.parametrize('strategy', ['C', 'A', 'B'])
def test_combination(strategy):
    run = compare(strategy)
    if strategy == 'B':
        assert run.requests[1]['messages'][-2]['content']
        assert '分别摘录支持和反驳' in run.requests[1]['messages'][-1]['content']
    result = run.result['result']
    saved = run.after['understanding']
    assert result['applied'] and result['goal']['complete']
    assert result['events'] == saved['events']
    assert saved['events'][1]['relations'][0]['subject'] == 'eng'
    assert len(saved['features']) == 21
    assert saved['features'][0]['detail'] == '林渡拥有铜表'
    independent = saved['features'][0]
    owner = ownership(independent['detail'], independent['quote'])
    assert owner.status == 'confirmed'
    assert owner.read('林渡') == ('拥有', '铜表')
    assert owner.read('铜表') == ('归…所有', '林渡')
    event = saved['events'][-1]
    assert event['action'] == '电池过热导致关机'
    direct, = causes(event['action'], event['layer'])
    assert (direct.sources[0].ref, direct.result.ref) == ('电池过热', '关机')
    assert [(f['quote'], f['detail']) for f in saved['features'][1:]] == [
        (f'灯{i}号', '红色') for i in range(20)]
    assert result['references'][0]['targets'] == ['person-8']
    assert saved['events'][-2]['participants'][0]['name'] == '他'
    first = next(json.loads(r['messages'][-1]['content']) for r in run.requests
                 if r['messages'][-1].get('tool_call_id') == 'submit_events')
    assert first['stage']['pending_relations'] == [[1, 0, 0]]
    assert first['stage']['verified_events'] == list(range(6))
    assert result['stages'][0]['resolved_relations'] == [[1, 0, 0]]
    budget = result['budget']['operation']
    assert budget['limits']['requests'] == 8
    used = budget['used']
    assert used['requests'] == len(run.requests)
    assert used['corrections'] == 1
    assert run.before['manual_decisions'] == run.after['manual_decisions']
    messages = [r['messages'] for r in run.requests]
    copies = sum(run.payload['raw_text'] in str(history) for history in messages)
    assert copies == len(messages)
    print('统计', strategy, used, '原文重复字符', (copies - 1) * len(run.payload['raw_text']),
          '阶段传递字符', sum(len(m.get('content') or '') for m in messages[-1]
                                  if m['role'] == 'assistant'))


def test_independent_ownership_flags_reversed_or_missing_endpoint():
    assert ownership('铜表拥有林渡', '林渡').status == 'review'
    with pytest.raises(ValueError, match='missing endpoint'):
        ownership('林渡拥有', '林渡')


def test_sequence_is_not_causal():
    assert not causes('电池过热随后关机', '现实')

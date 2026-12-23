"""同一合成章、同一操作限额，仅改变受控响应的职责划分。"""
import json
import pytest

from .story_combinations import compare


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
    assert saved['events'][-1]['action'] == '电池过热导致关机'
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

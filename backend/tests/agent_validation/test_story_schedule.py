"""固定 C 组，分别改变首轮可见范围、等待策略和任务并行度。"""
import pytest

from .story_combinations import compare, sample, schedule


@pytest.mark.parametrize('hidden', [1, 2, 0])
def test_context(hidden):
    basis, body = sample()
    rows = body['classifications']
    end = sum(len(row['excerpt']) for row in rows[:len(rows) - hidden])
    run = compare('C', hidden=hidden)
    assert run.payload['raw_text'] == basis.raw_text[:end]
    if hidden:
        tail = basis.raw_text[end:]
        assert tail not in str(run.requests[0])
        assert tail in str(run.requests[1]['messages'][-1])
    result = run.result['result']
    assert result['applied'] and result['references'][0]['targets'] == ['person-8']
    assert len(run.after['understanding']['features']) == 21
    assert run.after['understanding']['events'][-1]['action'] == '电池过热导致关机'
    assert len(run.requests) == 4 + bool(hidden)
    print('上下文', end, result['budget']['operation']['used'], '重复字数', end * (len(run.requests) - 1))


@pytest.mark.parametrize('width', [1, 2, 3])
def test_schedule(width):
    records = schedule(width)
    assert len(records) == 3
    assert len({row['task'] for row in records}) == 3
    assert max(sum(other['start'] <= row['start'] < other['end'] for other in records)
               for row in records) == width
    assert all(row['used']['requests'] == 5 for row in records)
    print('调度', width, records)


def test_early():
    run = compare('C', hidden=2, early=True)
    assert 'gap [203,220)' in str(run.requests[1]['messages'][-1])
    assert '林渡自述他要走' not in str(run.requests[:2])
    assert len(run.requests) == 6
    print('提前', run.result['result']['budget']['operation']['used'])
    assert run.result['result']['references'][0]['targets'] == ['person-8']
    assert len(run.after['understanding']['features']) == 21
    assert run.before['manual_decisions'] == run.after['manual_decisions']


def test_fragment_without_lookup_preserves_chapter():
    """提前组的停止对照。尾段未送达便结束，前段候选不可冒充完整交付。"""
    from .controlled import analyze
    from .test_owner_correction import call, feedback

    basis, body = sample()
    partial = dict(classifications=body['classifications'][:-2])
    submit = call('submit_events', request='partial', body=partial)
    with analyze(basis, {}, shared=True, merge_owner=True, verify_scope=True, variant='E',
                 staged='staged-203', candidate_requests=8, limits={'operation': {'requests': 8}},
                 rounds=[(submit, 'tool_calls')], final_reply=lambda _: '{}') as run:
        assert feedback(run.requests[1], 'submit_events') == {'blocked': '原文定位拒绝：gap [203,220)'}
        assert '林渡自述他要走' not in str(run.requests)
        assert run.before['understanding'] == run.after['understanding']
        print('未补查', run.result['status'], run.result['result']['budget']['operation']['used'])

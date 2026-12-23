"""冻结候选的受控读证对照。对错仅在任务结束后判分。"""
import json

import pytest

from .story_combinations import sample
from .controlled import analyze
from .handover import passage
from .test_owner_correction import call, feedback


@pytest.mark.parametrize('policy', ['R0', 'R1', 'R2'])
@pytest.mark.parametrize('blind', [True, False])
def test_mistake(policy, blind):
    basis, body = sample()
    body['classifications'][1]['events'][0]['relations'][0]['subject'] = 'lin'
    run = replay(basis, body, policy, blind, '误认')
    result = run.result['result']
    assert result['events'] == run.after['understanding']['events']
    assert not result['events'][1].get('relations')
    assert not result['goal']['complete']


def replay(basis, body, policy, blind, stance, *, risk=True):
    """受控响应只模拟认知提取，是否冲突及采用由章节业务裁定。"""
    submit = call('submit_events', request='first', body=body, final=False)

    def read(request):
        assert basis.raw_text in str(request['messages'])
        return stance, call('load_source_method')

    def review(request):
        messages = request['messages']
        position = -4 if blind else -2
        assert '分别摘录支持和反驳' in messages[position + 1]['content']
        receipt = feedback(request if blind else dict(messages=messages[:-2]), 'submit_events')
        ref = next(k for k, path in receipt['refs'].items() if path == [1, 0, 'event'])
        return call('edit_event', request='review', ref=ref, add='ownership_review',
                    value=dict(source=2, actor='阿旧', subject='lin', target='item',
                               stance=messages[position]['content']))

    steps = [submit]
    if policy == 'R2' or policy == 'R1' and risk:
        steps.insert(0 if blind else 1, read)
        steps.append(review)
    with analyze(basis, dict(done=True), shared=True, merge_owner=True, verify_scope=True, variant='E',
                 candidate_requests=8, limits={'operation': {'requests': 8}},
                 rounds=[(step, 'tool_calls') for step in steps], final_reply=lambda _: '{"done": true}') as run:
        assert run.before['manual_decisions'] == run.after['manual_decisions']
        request = run.requests[2 if blind and len(steps) > 1 else 1]
        actual = request['messages'][-2]['tool_calls'][0]['function']['arguments']
        assert json.loads(actual)['body'] == body
        assert not feedback(request, 'submit_events')['issues']
        if len(steps) > 1:
            receipt = feedback(run.requests[-1], 'edit_event')
            assert receipt['stage']['ownership_reviews'][0]['stance'] == stance
        print(policy, blind, run.result['result']['budget']['operation']['used'])
        return run


@pytest.mark.parametrize('policy', ['R0', 'R1', 'R2'])
@pytest.mark.parametrize('blind', [True, False])
@pytest.mark.parametrize('context,stance,risk', [
    ('林渡只是代为保管。', '相信', False),
    ('阿旧转述林渡自称拥有眼镜。', '相信', True),
    ('林渡澄清眼镜属于工程师，阿旧没有听见。', '误认', True),
    ('眼镜确实属于林渡。', '相信', False),
    ('眼镜由工程师和林渡共同拥有。', '相信', True),
    ('今天林渡已买下眼镜。', '误认', True),
])
def test_audit(policy, context, stance, risk, blind):
    basis, body = variant(context, stance)
    event, thought = [row['events'][0] for row in body['classifications'][1:3]]
    run = replay(basis, body, policy, blind, stance, risk=risk)
    result = run.result['result']
    assert len(run.requests) == (4 if policy == 'R2' or policy == 'R1' and risk else 2)
    assert result['events'] == run.after['understanding']['events']
    assert result['events'][2]['beliefs'] == thought['beliefs']
    blocked = thought['story_time'] == '现在' and (len(run.requests) == 2 or stance == '误认')
    assert result['goal']['complete'] != blocked
    assert result['events'][1].get('relations', []) == event['relations'][int(blocked):]


def variant(context, stance):
    basis, body = sample()
    rows = body['classifications']
    event = rows[1]['events'][0]
    rows[1]['excerpt'] = event['audience'] = '林渡替工程师把眼镜递给阿旧。'
    event['relations'][0]['subject'] = 'lin'
    if context == '眼镜由工程师和林渡共同拥有。':
        event['participants'].append(dict(ref='eng', name='工程师', role='仅被谈论', kind='person'))
        event['relations'].append(dict(subject='eng', kind='owns', target='item', status='成立'))
    thought = rows[2]['events'][0]
    if stance == '相信':
        rows[2]['excerpt'] = thought['audience'] = '阿旧相信眼镜属于林渡。'
        thought['action'] = '阿旧相信林渡拥有眼镜'
    elif context == '今天林渡已买下眼镜。':
        rows[2]['excerpt'] = thought['audience'] = '昨天阿旧误以为眼镜属于林渡。'
        thought['story_time'] = '昨天'
    rows[3] = passage(context, context)
    basis.raw_text = ''.join(row['excerpt'] for row in rows)
    return basis, body

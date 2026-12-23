"""第 32 票语义缺口。受控提供方收到复核提示后仍直接结束。"""
import pytest

from .handover import inputs, passage
from .story_handover import story_candidate
from .test_story_delivery import deliver
from .test_story_owner_matrix import owner_candidate


def test_missed_ownership():
    run, receipt, _ = deliver(owner_candidate('lin'))
    assert receipt['ownership_review'] == '逐条核对拥有关系的适用范围、原文支持与反证，区分动作、陈述、人物相信和客观归属。'
    assert [e['excerpt'] for e in receipt['events']] == [
        '工程师在车间外。', '林渡把工程师的眼镜递给阿旧。', '阿旧误以为眼镜属于林渡。', '林渡澄清眼镜属于工程师。']
    assert not receipt['complete'] and not run.result['result']['goal']['complete']
    events = run.after['understanding']['events']
    assert events == run.result['result']['events']
    assert not events[1].get('relations')
    assert events[2]['beliefs'] == [dict(character='阿旧', belief='眼镜属于林渡')]


@pytest.mark.parametrize('context,owners', [
    ('没有说明眼镜归谁。', ['lin']),
    ('林渡只是代为保管。', ['lin']),
    ('阿旧转述林渡自称拥有眼镜。', ['lin']),
    ('眼镜确实属于林渡。', ['lin']),
    ('眼镜由工程师和林渡共同拥有。', ['eng', 'lin']),
])
def test_same_transfer(context, owners):
    """前三区分无依据，后两例虽有独立依据仍待复核。相信不直接证明客观归属。"""
    body = story_candidate() if len(owners) == 2 else owner_candidate('lin')
    rows = body['classifications']
    rows[1]['excerpt'] = '林渡替工程师把眼镜递给阿旧。'
    event = rows[1]['events'][0]
    event['audience'] = rows[1]['excerpt']
    if len(owners) == 2:
        event['relations'].append(dict(subject='lin', kind='owns', target='item', status='成立'))
    belief = dict(character='阿旧', belief='眼镜属于林渡')
    rows[2:] = [passage(context, context), passage('阿旧相信眼镜属于林渡。', '阿旧相信林渡拥有眼镜', beliefs=[belief])]
    basis = inputs(True)
    basis.raw_text = ''.join(row['excerpt'] for row in rows)
    run, receipt, _ = deliver(body, basis=basis)
    assert receipt['ownership_review'] and not receipt['issues']
    assert [e['excerpt'] for e in receipt['events']] == [r['excerpt'] for r in rows]
    events = run.after['understanding']['events']
    assert not run.result['result']['goal']['complete'] and events == run.result['result']['events']
    assert [link['subject'] for link in events[1].get('relations', [])] == owners[:-1]
    assert events[3]['beliefs'] == [belief]

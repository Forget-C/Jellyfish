"""T04、T05、T08、T09、T19 用旧稿原文补查独立归属。评分仅核对重读。"""
import json

import pytest

from .test_fact_batches import facts_task
from .test_story_strategies import variant


@pytest.mark.parametrize('context,stance,kind,expected', [
    ('林渡只是代为保管。', '相信', '代管', []),
    ('阿旧转述林渡自称拥有眼镜。', '相信', '转述', []),
    ('林渡澄清眼镜属于工程师，阿旧没有听见。', '误认', '误认', []),
    ('眼镜确实属于林渡。', '相信', '客观归属', ['林渡']),
    ('眼镜由工程师和林渡共同拥有。', '相信', '客观归属', ['林渡', '工程师']),
    ('今天林渡已买下眼镜。', '误认', '客观归属', ['林渡']),
])
def test_independent_ownership(context, stance, kind, expected):
    basis, body = variant(context, stance)
    raw = basis.raw_text
    claimants = body['classifications'][1]['events'][0]['relations']
    names = {'lin': '林渡', 'eng': '工程师'}
    identities = [dict(unit=1, name=name, excerpt=anchor, reason='直接出现',
                       attributes=dict(kind='object' if name == '眼镜' else 'person'),
                       aliases=[dict(unit=1, excerpt=name, occurrence=i+1) for i in range(raw.count(name))])
                  for name, anchor in [('林渡', '林渡替'), ('工程师', '工程师在'), ('阿旧', '给阿旧'), ('眼镜', '把眼镜')]]
    with facts_task(raw, identities) as (read, analyze, _, _, replies, receipts):
        ids = {p['name']: p['id'] for p in read()['understanding']['identity_reading']['identities']}
        delivery = body['classifications'][1]['excerpt']
        quote = context if '眼镜' in context else delivery
        claims = [dict(code='owns', source=ids[names[row['subject']]], target=ids['眼镜'], scope='现实',
                       start=raw.index(quote), excerpt=quote) for row in claimants]
        if context.startswith('今天'):
            claims[0]['period'] = dict(change='started', when='今天')
        args = json.dumps(dict(body=json.dumps(dict(relations=claims))))
        replies.extend([
            ([dict(type='function', id='submit', function=dict(name='submit_facts', arguments=args))], 'tool_calls'),
            ('{}', 'stop'),
            (json.dumps(dict(findings=[dict(claim=c, kind=kind, reason=context, counter=[]) for c in claims])), 'stop'),
        ])
        task = analyze('story_facts')
        assert task['status'] == 'succeeded', task
        assert len(receipts) == 5
        feedback = receipts[-2]['request']['messages'][-1]
        assert feedback['role'] == 'tool' and 'pending_review' in feedback['content']
        blind = json.loads(receipts[-1]['request']['messages'][-1]['content'])
        assert blind['raw_text'] == raw and blind['review_objects'] == [ids['眼镜']]
        assert 'relations' not in blind
        reviews = task['result']['stages'][0]['ownership_reviews']
        assert [r['kind'] for r in reviews] == [kind] * len(claims)
        saved = read()['understanding']['relations']
        assert len(saved) == len(claims)
        assert all(row['target'] == ids['眼镜'] and row['excerpt'] == quote for row in saved)
        assert task['result']['relations'] == saved
        assert [row['source'] for row in saved if not row.get('pending_review')] == [ids[name] for name in expected]
        if context.startswith('今天'):
            assert saved[0]['period']['when'] == '今天'

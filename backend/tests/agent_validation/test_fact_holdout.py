"""第 59 票。新短章只把正文交给公开任务，按重读核对独立事实。"""
import json

import pytest

from .test_fact_batches import facts_task
from .test_fact_handover import identities
from .test_owner_correction import call


@pytest.mark.parametrize('positive', [False, True])
def test_holdout_joint_cause_survives_ownership_repair(positive):
    line = '林渡把工程师的眼镜递给阿旧。'
    thought = '阿旧误以为眼镜属于林渡。'
    consequence = '暴雨和断电共同导致停航。'
    raw = line + thought + consequence
    with facts_task(raw, identities(raw)) as (read, analyze, event, _, replies, receipts):
        ids = {p['name']: p['id'] for p in read()['understanding']['identity_reading']['identities']}

        def actor(word, role, offset=0):
            return dict(identity_id=ids[word], start=raw.index(word, offset), excerpt=word, role=role)

        delivery = dict(event(line), action='递给', outcome=dict(start=9, excerpt='递给阿旧'),
                        transfer=dict(giver=0, item=7, recipient=11), participants=[
                            actor('林渡', '递交者'), actor('眼镜', '被递交物'), actor('阿旧', '接收方')])
        mistaken = dict(event(thought), action='误以为', participants=[
            actor('阿旧', '认知者', 14), actor('眼镜', '认知中的物件', 14), actor('林渡', '认知中的物主', 14)],
            cognition=dict(start=19, excerpt='眼镜属于林渡', stance='误认', scope='现实',
                           basis=dict(start=16, excerpt='误以为')))
        causes = [dict(start=raw.index(w), excerpt=w, action=w) for w in ('暴雨', '断电')]
        halt = dict(event('停航'), causes=[dict(start=26, excerpt=consequence, meaning='joint', sources=causes)])
        edge = dict(start=0, excerpt=line, action='递给', source_start=0, target_start=7)
        wrong = dict(start=0, excerpt=line, code='owns', source=ids['林渡'], target=ids['眼镜'],
                     scope='现实', event_links=[edge])
        first = dict(events=[delivery, mistaken, event('暴雨'), event('断电'), halt], relations=[wrong])
        findings = [dict(claim=wrong, kind='转交', reason='仅为转交', counter=[])]
        if positive:
            claim = dict(wrong, source=ids['工程师'], event_links=[dict(edge, source_start=3)])
            findings.append(dict(claim=claim, kind='客观归属', reason='工程师的眼镜', counter=[],
                                 owner_anchor=dict(start=3, excerpt='工程师')))
        replies.extend([(call('submit_facts', body=json.dumps(first)), 'tool_calls'),
                        ('{}', 'stop'), (json.dumps(dict(findings=findings)), 'stop')])
        task = analyze('story_facts')
        assert task['status'] == 'succeeded', task.get('error')
        result = task['result']
        saved = read()['understanding']
        assert len(receipts) == 5
        assert 'pending_review' in receipts[-2]['request']['messages'][-1]['content']
        blind = json.loads(receipts[-1]['request']['messages'][-1]['content'])
        assert blind['raw_text'] == raw and blind['review_objects'] == [ids['眼镜']]
        assert 'relations' not in blind
        assert result['events'] == saved['events']
        handover, belief, rain, outage, stop = sorted(saved['events'], key=lambda e: e['start'])
        assert handover['transfer'] == dict(ended=ids['林渡'], item=ids['眼镜'], started=ids['阿旧'])
        assert belief['cognition']['truth'] is False
        assert belief['cognition']['excerpt'] == '眼镜属于林渡'
        assert (belief['participants'][0]['identity_id'], belief['participants'][0]['role']) == (ids['阿旧'], '认知者')
        assert [p['start'] for p in handover['participants'][:3]] == [0, 7, 11]
        assert [rain['start'], outage['start'], stop['start']] == [26, 29, 35]
        joint, = stop['causes']
        assert joint['meaning'] == 'joint' and [s['start'] for s in joint['sources']] == [26, 29]
        assert result['relations'] == saved['relations']
        owner, = saved['relations']
        used = result['budget']['task']['used']
        print(positive, used, result['goal'], result['stages'][0].get('questions'))
        assert (used['requests'], used['tools'], used['corrections']) == (3, 1, 1)
        if not positive:
            assert owner['source'] == ids['林渡'] and owner['pending_review']
            assert not result['goal']['complete']
            return
        assert result['stages'][0]['withdrawn_ownership'][0]['source'] == ids['林渡']
        assert owner['source'] == ids['工程师'] and owner['target'] == ids['眼镜']
        assert not owner.get('pending_review')
        assert not result['goal']['complete']
        assert result['stages'][0]['questions'] == [dict(start=19, excerpt='眼镜属于林渡', need='核实真实归属')]
        assert owner['event_links'] == [dict(edge, source_start=3)]

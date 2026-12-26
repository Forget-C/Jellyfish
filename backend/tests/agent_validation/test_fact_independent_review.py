"""AN-09 同稿首判不同，独立复核仅收到原有材料和物件定位。"""
import json

import pytest

from .handover import inputs
from .test_fact_batches import facts_task
from .test_fact_handover import identities, original


@pytest.mark.parametrize('verdict', ['待辨', '确认', '反驳'])
def test_independent_review(verdict):
    raw = inputs().raw_text
    with facts_task(raw, identities(raw), defaults=True) as (read, analyze, event, _, replies, receipts):
        before = read()['understanding']['identity_reading']
        ids = {p['name']: p['id'] for p in before['identities']}
        body, review = original(event, ids, verdict != '确认')
        if verdict == '待辨':
            review = dict(findings=[dict(claim=body['relations'][0], kind='待辨', reason='归属证据不足', counter=[])])
        outside = dict(start=0, excerpt='工程师', identity_id=ids['工程师'], role='所在者',
                       states=[dict(start=3, excerpt='在车间外', value='在车间外', change='observed')],
                       features=[dict(kind='称谓', detail='工程师', purpose='辨认', duration='未知')])
        body['events'].insert(0, dict(event(raw[:8]), action='在车间外', participants=[outside]))
        replies.extend([(json.dumps(body), 'stop'), (json.dumps(review), 'stop')])
        task = analyze('story_facts')
        assert task['status'] == 'succeeded', task.get('error')
        result = task['result']
        stage, = result['stages']
        print(task['task_id'], stage, result['budget']['task']['used'])
        assert result['budget']['task']['used']['corrections'] == 0
        assert len(receipts) == 4
        initial = json.loads(receipts[2]['request']['messages'][-1]['content'])
        system, user = receipts[3]['request']['messages']
        assert system['role'] == 'system' and user['role'] == 'user'
        assert all(identity not in system['content'] for identity in ids.values())
        blind = json.loads(user['content'])
        assert blind == dict({key: initial[key] for key in (
            'raw_text', 'classifications', 'identities', 'references', 'source_mentions', 'explanations', 'fact_target'
        )}, review_objects=[ids['眼镜']], review_spans=[[8, 22]])
        saved = read()['understanding']
        assert saved['identity_reading'] == before
        assert saved['events'] == result['events']
        first, delivery, thought, speech = saved['events']
        engineer, = first['participants']
        assert engineer['features'][0]['detail'] == '工程师'
        assert engineer['states'][0]['excerpt'] == '在车间外'
        roles = {person['role']: person['identity_id'] for person in delivery['participants']}
        assert roles['递交者'] == ids['林渡'] and roles['接收方'] == ids['阿旧'] and roles['被递交物'] == ids['眼镜']
        assert delivery['transfer'] == dict(ended=ids['林渡'], started=ids['阿旧'], item=ids['眼镜'])
        assert thought['cognition']['truth'] is False and speech['statement']['excerpt'] == '眼镜属于工程师'
        assert saved['relations'] == result['relations']
        owner, = saved['relations']
        pending = verdict == '待辨'
        assert bool(owner.get('pending_review')) == pending
        assert owner['source'] == ids['林渡' if pending else '工程师'] and owner['target'] == ids['眼镜']
        assert owner['event_links'][0]['source_start'] == (8 if pending else 11)
        assert owner['event_links'][0]['target_start'] == 15
        finding, = stage['ownership_reviews']
        assert finding['kind'] == ('待辨' if pending else '客观归属')
        assert finding['adopted'] == (not pending)
        if verdict == '反驳':
            assert stage['withdrawn_ownership'][0]['source'] == ids['林渡']
        assert bool(stage.get('withdrawn_ownership')) == (verdict == '反驳')
        assert {q['start'] for q in stage['questions']} == ({8, 11, 27} if pending else {27})
        assert not result['goal']['complete']

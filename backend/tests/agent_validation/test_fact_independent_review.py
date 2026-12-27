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
        for layer in ('task', 'operation'):
            used = result['budget'][layer]['used']
            assert (used['requests'], used['tools'], used['corrections']) == (2, 0, 0)
        for row in receipts[2:]:
            assert '自主修正 0/' in row['request']['messages'][0]['content']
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
        gap, = stage['ownership_gaps']
        assert gap['span'] == [27, 33] and gap['excerpt'] == '眼镜属于林渡'
        assert gap['item'] == ids['眼镜'] and gap['mistaken_owner'] == ids['林渡']
        assert gap['basis']['start'] == 24 and gap['basis']['excerpt'] == '误以为'
        assert gap['reason'] == 'missing_linked_counterevidence'
        assert not gap['actions'] and gap['first_request'] == 1
        assert gap['remaining']['task']['requests'] == 6
        assert any(q['start'] == 27 for q in result['coverage']['questions'])


@pytest.mark.parametrize('linked', [True, False])
def test_mistaken_owner_feedback(linked):
    from .test_owner_correction import call, feedback

    raw = inputs().raw_text
    with facts_task(raw, identities(raw), defaults=True) as (read, analyze, event, _, replies, receipts):
        ids = {p['name']: p['id'] for p in read()['understanding']['identity_reading']['identities']}
        body, review = original(event, ids, not linked)
        body['events'].insert(0, dict(event(raw[:8]), action='在车间外'))
        if linked:
            review['findings'].append(dict(
                claim=dict(start=22, excerpt=raw[22:34], source=ids['林渡'], target=ids['眼镜'],
                           code='owns', scope='现实'),
                kind='误认', reason='阿旧误以为', counter=[dict(start=8, excerpt=raw[8:22])]))
        else:
            review = dict(findings=[dict(claim=body['relations'][0], kind='客观归属', reason='林渡递交', counter=[])])

        def finish(request):
            gaps = feedback(request, 'submit_facts').get('ownership_gaps', [])
            return '{}' if gaps and gaps[0]['actions'] == ['ownership_review'] else '{"invalid":true}'

        def blind_review(request):
            payload = json.loads(request['messages'][-1]['content'])
            return json.dumps(review if payload.get('review_objects') == [ids['眼镜']] else {})

        replies.append((call('submit_facts', body=json.dumps(body)), 'tool_calls'))
        if not linked:
            replies.append((finish, 'stop'))
        replies.append((blind_review, 'stop'))
        task = analyze('story_facts')
        assert task['status'] == 'succeeded', task.get('error')
        assert len(receipts) == (4 if linked else 5)
        if not linked:
            gap, = feedback(receipts[3]['request'], 'submit_facts')['ownership_gaps']
            assert gap['span'] == [27, 33] and gap['item'] == ids['眼镜']
            assert gap['actions'] == ['ownership_review'] and gap['reason'] == 'independent_review_pending'
            assert gap['remaining']['task']['requests'] == 7
        system, user = receipts[-1]['request']['messages']
        assert system['role'] == 'system'
        blind = json.loads(user['content'])
        assert blind['review_objects'] == [ids['眼镜']] and 'relations' not in blind
        result = task['result']
        stage, = result['stages']
        print(task['task_id'], stage, result['goal'])
        saved = read()['understanding']
        assert saved['events'] == result['events']
        assert saved['events'][2]['cognition']['truth'] is False
        assert saved['events'][1]['transfer']['ended'] == ids['林渡']
        assert saved['relations'] == result['relations']
        if linked:
            owner, = saved['relations']
            assert owner['source'] == ids['工程师'] and not owner.get('pending_review')
        else:
            # 仅固定未决保护，避免把 S06g 尚待修正的错误物主写成验收要求。
            print('双判错误的实际采用', [name for name, key in ids.items()
                                           if any(row['source'] == key and not row.get('pending_review')
                                                  for row in saved['relations'])])
            assert {q['start'] for q in stage['questions']} >= {11, 27}
        assert bool(stage.get('ownership_gaps')) != linked
        assert result['goal']['complete'] == linked
        assert any(q['start'] == 27 for q in result['coverage']['questions']) != linked


def test_mistaken_owner_requires_review_budget():
    raw = inputs().raw_text
    with facts_task(raw, identities(raw), defaults=True, request_cap=1) as (read, analyze, event, _, replies, receipts):
        ids = {p['name']: p['id'] for p in read()['understanding']['identity_reading']['identities']}
        body, _ = original(event, ids, False)
        replies.append((json.dumps(body), 'stop'))
        task = analyze('story_facts')
        assert task['status'] == 'succeeded' and len(receipts) == 3
        result = task['result']
        gap, = result['stages'][0]['ownership_gaps']
        print(task['task_id'], gap)
        assert gap['span'] == [27, 33] and gap['reason'] == 'review_budget_exhausted'
        assert gap['remaining']['task']['requests'] == 0 and not gap['actions']
        assert not result['goal']['complete']
        assert read()['understanding']['relations'][0]['pending_review']

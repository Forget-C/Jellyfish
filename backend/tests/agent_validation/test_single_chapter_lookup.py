"""F637 对照正式剧情事实的出处补查和旧分批入口的拒绝。"""
import json
from copy import deepcopy

import pytest

from .handover import inputs
from .test_fact_batches import facts_task
from .test_fact_handover import handover_basis, identities, original
from .test_owner_correction import call, feedback
from .test_story_new_evidence import paired
from .test_story_staged import CARE, OWNER


@pytest.mark.parametrize('tail', [OWNER, CARE], ids=['ownership', 'custody'])
def test_retired_staged_lookup_is_rejected(tail):
    """旧分批夹具曾强选 C 组和八次请求，不能用于证明当前入口首次取得新证据。"""
    with pytest.raises(ValueError, match='旧候选组已退出'):
        with paired(tail, missing=True, cap=8):
            pytest.fail('旧选择不得启动受控任务')


@pytest.mark.parametrize('cap', [3, 4, 5, None])
@pytest.mark.parametrize('short', [False, True], ids=['original', 'transfer'])
def test_formal_source_endpoint_repair(cap, short):
    """正式剧情事实专项首轮已见全文，第二次查询只能证明重新定位。"""
    raw = inputs().raw_text[:22] if short else inputs().raw_text
    with facts_task(raw, identities(raw), defaults=True, request_cap=cap,
                    interrupt='return-3' if short and cap is None else None) as (
            read, analyze, event, _, replies, receipts):
        before = read()['understanding']
        ids = {p['name']: p['id'] for p in before['identity_reading']['identities']}
        body, review = original(event, ids, False, transfer_only=short)
        if short:
            outside = dict(event(raw[:8]), action='在车间外', participants=[
                dict(start=0, excerpt='工程师', identity_id=ids['工程师'], role='所在者')])
            body['events'] = [outside, body['events'][0]]
        first = deepcopy(body)
        first['relations'][0]['event_links'][0]['source_start'] = 19

        def locate(request):
            assert json.loads(request['messages'][1]['content'])['raw_text'] == raw
            return call('search_source', query='递给')

        def propose(request):
            hit, = feedback(request, 'search_source')['matches']
            assert hit['excerpt'] == '递给' and hit['reference'] and '工程师的眼镜' in hit['context']
            return call('submit_facts', body=json.dumps(first))

        def lookup(request):
            issue = feedback(request, 'submit_facts')['issue']
            assert '事件 [8] 的关系端点 source [19]' in issue
            assert ids['工程师'] in issue and '只修正' in issue and '不匹配' in issue
            return call('search_source', query='工程师')

        def repair_endpoint(request):
            hits = feedback(request, 'search_source')['matches']
            match, = [row for row in hits if row['start'] == 11]
            assert match['reference'] and '工程师的眼镜递给阿旧' in match['context']
            assert match['excerpt'] == '工程师'
            return json.dumps(body)

        def supplement(request):
            assert read()['understanding'] == before
            payload = json.loads(request['messages'][-1]['content'])
            opening, = payload['coverage_gaps']
            owner, = payload['ownership_gaps']
            assert opening['span'] == [0, 8] and opening['checked'] == [[8, 46]]
            assert opening['first_request'] == 4 and 'submit_facts' in opening['actions']
            assert opening['remaining']['task']['requests'] == 4
            assert owner['span'] == [27, 33] and owner['actions'] == ['ownership_review']
            assert payload['raw_text'] == raw
            return json.dumps(dict(events=[dict(event(opening['excerpt']), action='在车间外')]))

        def verify(request):
            assert read()['understanding'] == before
            assert len(request['messages']) == 2
            blind = json.loads(request['messages'][-1]['content'])
            assert blind['review_objects'] == [ids['眼镜']] and '工程师的眼镜' in blind['raw_text']
            assert not {'events', 'relations', 'coverage_gaps', 'ownership_gaps'} & blind.keys()
            return json.dumps(review)

        def respond(request):
            payload = json.loads(request['messages'][-1]['content'])
            return verify(request) if 'review_objects' in payload else supplement(request)

        replies.extend((step, 'tool_calls') for step in (locate, propose, lookup))
        replies.extend([(repair_endpoint, 'stop'), (respond, 'stop'), (verify, 'stop')])
        task = analyze('story_facts')
        print(task['task_id'], task['error'], task['result']['budget']['task'])
        result = task['result']
        used = result['budget']['task']['used']
        assert (used['tools'], used['corrections']) == (3, 1)
        continued = not short and cap is None
        assert len(receipts) - 2 == used['requests'] == (6 if continued else min(cap or 8, 5))
        for row, (tools, rounds) in zip(receipts[2:], [(0, 0), (1, 0), (2, 1), (3, 1), (3, 1), (3, 1)]):
            system = row['request']['messages'][0]['content']
            assert f'工具 {tools}/' in system and f'自主修正 {rounds}/' in system
        assert result['budget']['task']['limits']['requests'] == (cap or 8)
        assert [(r['origin'], r['received']) for r in result['budget']['delivery']] == [
            ('agent', 2), ('agent', None if cap == 3 else 4)]
        assert not any(r['new_text'] for r in result['budget']['reading'])
        saved = read()['understanding']
        if cap == 3:
            assert task['status'] == 'failed'
            assert not saved.get('events') and not saved.get('relations')
            return
        assert task['status'] == 'succeeded', task.get('error')
        assert result['applied'] and result['goal']['complete'] == (short and cap != 4)
        assert {q['start'] for q in result['stages'][0]['questions']} == (set() if short else {27} if continued else {0, 27})
        spans = [[0, 8], [8, 22]] if short else [[8, 22], [22, 34], [34, 46]]
        if continued:
            gap, = result['stages'][0]['ownership_gaps']
            assert gap['span'] == [27, 33] and gap['first_request'] == 4
            assert gap['remaining']['task']['requests'] == 2
            assert gap['reason'] == 'missing_linked_counterevidence' and not gap['actions']
            assert not result['coverage']['chapter_complete']
            spans.insert(0, [0, 8])
        assert result['goal']['adopted_events'] == spans
        assert saved['events'] == result['events'] and saved['relations'] == result['relations']
        assert saved['identity_reading'] == before['identity_reading']
        relation, = saved['relations']
        assert relation['code'] == 'owns' and relation['source'] == ids['工程师']
        assert relation['target'] == ids['眼镜'] and bool(relation.get('pending_review')) == (cap == 4)
        delivery = next(row for row in saved['events'] if row['start'] == 8)
        assert delivery['transfer'] == dict(ended=ids['林渡'], item=ids['眼镜'], started=ids['阿旧'])
        participant = delivery['participants'][-1]
        assert participant['role'] == '仅关联' and participant['identity_id'] == ids['工程师']


@pytest.mark.parametrize('second', ['repeat', 'target', 'structure'])
def test_fact_diagnosis_after_reclaim(second):
    raw = inputs().raw_text
    with facts_task(raw, identities(raw), defaults=True, interrupt='return-2') as (
            read, analyze, event, _, replies, receipts):
        ids = {p['name']: p['id'] for p in read()['understanding']['identity_reading']['identities']}
        body, review = original(event, ids, False)
        body['events'].insert(0, dict(event(raw[:8]), action='在车间外'))
        wrong = deepcopy(body)
        wrong['relations'][0]['event_links'][0]['source_start'] = 19
        if second == 'repeat':
            wrong['relations'][0]['event_links'][0]['target_start'] = 8
        again = deepcopy(wrong)
        if second == 'target':
            again = deepcopy(body)
            again['relations'][0]['event_links'][0]['target_start'] = 19
        for index, candidate in enumerate((json.dumps(wrong), '{' if second == 'structure' else json.dumps(again))):
            submission = call('submit_facts', body=candidate)
            submission[0]['id'] = f'batch-{index}'
            replies.append((submission, 'tool_calls'))
        replies.extend([(json.dumps(body), 'stop'), (json.dumps(review), 'stop')])
        task = analyze('story_facts')
        assert task['status'] == 'succeeded', task.get('error')
        budget = task['result']['budget']
        print(task['task_id'], second, budget['stages'])
        rounds = 1 if second == 'repeat' else 2
        assert len(receipts) == 6
        for layer in ('task', 'operation'):
            used = budget[layer]['used']
            assert (used['requests'], used['tools'], used['corrections']) == (4, 2, rounds)
        for row, count in zip(receipts[2:], [0, 1, rounds, rounds], strict=True):
            assert f'自主修正 {count}/' in row['request']['messages'][0]['content']
        assert budget['stages']['semantic']['corrections'] == (2 if second == 'target' else 1)
        if second == 'structure':
            assert budget['stages']['structure']['corrections'] == 1
        relation, = read()['understanding']['relations']
        assert not relation.get('pending_review') and relation['source'] == ids['工程师']


def test_both_wrong_endpoints_are_reported_together():
    from app.services.chapters.story_analysis import FactBatches
    from app.services.directing.errors import DirectingOutputError

    basis, _, body, _ = handover_basis(True)
    body['relations'][0]['event_links'][0].update(source_start=19, target_start=8)
    with pytest.raises(DirectingOutputError, match=r'关系端点 source \[19\].*关系端点 target \[8\]'):
        FactBatches(basis).submit(json.dumps(body))

"""T01、T08、T19 同一物件的真实归属与仅经手者分别复核。"""
import json
from uuid import uuid4

import pytest

from tests.simplification_baseline import stop, workload
from .controlled import CHAPTER, provider
from .test_admission import execute


@pytest.mark.parametrize('historic, interrupt', [
    (True, None), (False, None), ('direct', None), ('tool', None), ('tool', 'call-3'), ('tool', 'return-3'),
])
def test_blind_reading_before_comparing_ownership(historic, interrupt):
    check_ownership(historic, interrupt)


def check_ownership(historic, interrupt, *, mysql_delivery=None):
    line = '林渡代为保管工程师的眼镜。'
    thought = '阿旧相信工程师拥有眼镜。'
    raw = line + thought
    anchors = {'工程师': '工程师的', '眼镜': '的眼镜'}
    if historic:
        from .handover import inputs
        raw = inputs().raw_text
        line = '林渡把工程师的眼镜递给阿旧。'
        anchors.update(林渡='林渡把', 阿旧='给阿旧')
    occurrences = {'林渡': 1, '工程师': 2, '眼镜': 1, '阿旧': 1} if historic in ('direct', 'tool') else {}
    replies = [(json.dumps(value), 'stop') for value in (
        dict(classifications=[dict(excerpt=raw, category='剧情正文')]),
        dict(identities=[dict(unit=1, name=name, excerpt=anchors.get(name, name), reason='直接出现',
                              aliases=[dict(unit=1, excerpt=name, occurrence=occurrences[name])] if occurrences else [],
                              attributes=dict(kind='object' if name == '眼镜' else 'person'))
                         for name in ('林渡', '工程师', '眼镜', '阿旧')]))]
    with workload(iter(replies), worker_env={'JELLYFISH_SOURCE_AGENT': '1'},
                  provider_handler=provider, mysql=mysql_delivery is not None) as (client, _, receipts, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=raw, expected_basis_version=read()['basis_version'])).raise_for_status()
        worker = launch()
        followup = {}

        def analyze(scope):
            nonlocal worker
            before = read()
            if scope == 'story_facts' and interrupt:
                stop(worker)
            request = dict(request_id=str(uuid4()), scope=scope, basis_version=before['basis_version'], **followup)
            if scope == 'story_facts' and mysql_delivery:
                accepted = mysql_delivery(client, request, replies, receipts)
            else:
                accepted = client.post(CHAPTER + '/analysis/tasks', json=request)
            if scope == 'story_facts' and interrupt:
                assert launch(interrupt=interrupt).wait(timeout=45) == 81
                assert read() == before and len(receipts) == (4 if interrupt == 'call-3' else 5)
                worker = launch()
            task = execute(client, worker, accepted)
            followup['followup'] = dict(task_id=task['task_id'], intent='reanalyze_with_new_budget')
            assert task['status'] == 'succeeded', task
            return task['result']

        analyze('classification')
        ids = {p['name']: p['id'] for p in analyze('identity_reading')['identity_reading']['identities']}
        owner = dict(start=raw.index(line), excerpt=line, code='owns', source=ids['工程师'], target=ids['眼镜'], scope='现实')
        keeper = dict(owner, source=ids['林渡'])
        if historic in ('direct', 'tool'):
            link = dict(start=8, excerpt=line, action='递给', source_start=8, target_start=15)
            event = dict(start=8, excerpt=line, action='递给', nature='实际发生', layer='现实',
                         story_time='待定', audience='可见', outcome=dict(start=17, excerpt='递给阿旧'),
                         transfer=dict(giver=8, item=15, recipient=19),
                         participants=[dict(identity_id=ids[name], role=role, start=start, excerpt=name)
                                       for name, role, start in [('林渡', '递交者', 8), ('眼镜', '被递交物', 15),
                                                                 ('阿旧', '接收方', 19)]])
            keeper.update(event_links=[link])
            owner.update(event_links=[dict(link, source_start=11)])
            body = json.dumps(dict(events=[event], relations=[keeper]))
            if historic == 'tool':
                replies.append(([dict(type='function', id='submit', function=dict(
                    name='submit_facts', arguments=json.dumps(dict(body=body))))], 'tool_calls'))
                body = '{}'
            replies.extend([(body, 'stop'), (json.dumps(dict(findings=[
                dict(claim=keeper, kind='转交', reason='只证明转交', counter=[]),
                dict(claim=owner, kind='客观归属', reason='工程师的眼镜', counter=[],
                     owner_anchor=dict(start=11, excerpt='工程师')),
            ])), 'stop')])
            result = analyze('story_facts')
            if historic == 'tool':
                used = result['budget']['task']['used']
                assert len(receipts) == 5 and (used['requests'], used['tools'], used['corrections']) == (3, 1, 1)
                feedback = receipts[-2]['request']['messages'][-1]
                assert feedback['role'] == 'tool' and 'pending_review' in feedback['content']
            blind = json.loads(receipts[-1]['request']['messages'][-1]['content'])
            assert blind['raw_text'] == raw and blind['review_objects'] == [ids['眼镜']]
            saved = read()['understanding']
            relation, = saved['relations']
            assert relation['source'] == ids['工程师'] and not relation.get('pending_review')
            assert all(q['need'] not in ('被递交物', '归属限定') for q in result['stages'][0]['questions'])
            assert relation['event_links'] == owner['event_links']
            assert result['relations'] == [relation]
            delivery, = saved['events']
            assert delivery['transfer'] == dict(ended=ids['林渡'], started=ids['阿旧'], item=ids['眼镜'])
            assert [(p['name'], p['role']) for p in delivery['participants']][-1] == ('工程师', '仅关联')
            assert result['stages'][0]['withdrawn_ownership'][0]['source'] == ids['林渡']
            return
        call = dict(type='function', id='lookup', function=dict(name='search_source', arguments=json.dumps(dict(query='眼镜'))))
        kind = '转交' if historic else '代管'
        counter = [dict(start=raw.index('阿旧误'), excerpt='阿旧误以为眼镜属于林渡。')] if historic else []
        replies.extend([
            (json.dumps(dict(relations=[keeper, owner])), 'stop'),
            ([call], 'tool_calls'),
            (json.dumps(dict(findings=[
                dict(claim=keeper, kind=kind, reason='只证明' + kind, counter=counter),
                dict(claim=owner, kind='客观归属', reason='叙述者明确眼镜所属', counter=[]),
            ])), 'stop'),
        ])
        result = analyze('story_facts')
        assert len(receipts) == 5
        blind = json.loads(receipts[-2]['request']['messages'][-1]['content'])
        assert blind['raw_text'] == raw and blind['review_objects'] == [ids['眼镜']]
        assert 'relations' not in blind
        feedback = receipts[-1]['request']['messages'][-1]
        assert feedback['role'] == 'tool' and line in feedback['content']
        stage, = result['stages']
        assert stage['pending_review'] == [0] and not result['goal']['complete']
        assert [row['kind'] for row in stage['ownership_reviews']] == [kind, '客观归属']
        assert result['budget']['task']['used']['corrections'] == 1
        if historic:
            assert stage['ownership_reviews'][0]['counter'][0]['excerpt'] == counter[0]['excerpt']
        wrong, right = read()['understanding']['relations']
        assert wrong['pending_review'] and 'review_reason' not in wrong
        assert not right.get('pending_review') and right['source'] == ids['工程师']
        assert result['relations'] == [wrong, right]


def test_contradictory_findings_cannot_be_resolved_by_voting():
    from app.services.chapters.story_analysis import FactBatches
    from app.services.chapters.ownership_evidence import review_candidates
    from .test_chapter_relations import chapter, LINK

    inputs = chapter()
    result = FactBatches(inputs).submit(json.dumps(dict(relations=[LINK])))
    assert result.stages[0]['pending_review'] == [0]
    support = dict(claim=LINK, kind='客观归属', reason='直接说明', counter=[])
    counter = dict(start=0, excerpt='林渡拥有铜表。')
    other = dict(support, claim=dict(LINK, basis='story'), kind='误认', counter=[counter])
    review_candidates(inputs, result, json.dumps(dict(findings=[support, other])))
    assert result.relations[0]['pending_review']
    assert not result.stages[0]['complete']


def test_positive_support_is_required_and_must_be_located_independently():
    from app.services.chapters.story_analysis import FactBatches
    from app.services.chapters.ownership_evidence import review_candidates
    from .test_chapter_relations import chapter, LINK

    for kind, text in [('代管', '林渡代管铜表。'), ('转交', '林渡转交铜表。'), ('自称', '林渡自称拥有铜表。'),
                       ('相信', '阿旧相信林渡拥有铜表。'), ('转述', '阿旧转述林渡拥有铜表。'), ('客观归属', '林渡拥有铜表。')]:
        claim = dict(LINK, excerpt=text)
        inputs = chapter(text)
        for change in ({}, dict(counter=[dict(start=0, excerpt='原文中没有')]),
                       dict(claim=dict(claim, scope='另一日期')), dict(claim=dict(claim, source='同名'))):
            result = FactBatches(inputs).submit(json.dumps(dict(relations=[claim])))
            finding = dict(claim=claim, kind=kind, reason='逐处核对', counter=[])
            finding.update(change)
            review_candidates(inputs, result, json.dumps(dict(findings=[finding])))
            assert result.stages[0]['complete'] == (kind == '客观归属' and not change)


@pytest.mark.parametrize('case', ['受托', '只排除', '新增身份', '同名待辨', '时间不符', '既有独占', '既有误认', '反证', '正例'])
def test_recover_only_confirmed_owner(case):
    from app.services.chapters.story_analysis import FactBatches
    from app.services.chapters.ownership_evidence import restore_owner
    from app.services.chapters.independent_relations import read_relations
    from .test_chapter_relations import chapter

    text = '2024年1月1日林渡递出工程师的铜表。林渡自称全部归他。'
    inputs = chapter(text)
    start = text.index('工程师')
    engineer = dict(id='e', name='工程师', excerpt='工程师', start=start, end=start+3, attributes=dict(kind='person'))
    if case != '新增身份':
        inputs.identities.append(engineer)
    if case == '同名待辨':
        inputs.identities.append(dict(engineer, id='e2'))
    ref = dict(start=0, excerpt=text, action='递出', source_start=text.index('林渡'), target_start=text.index('铜表'))
    event = dict(start=0, excerpt=text, action='递出', nature='实际发生', layer='现实', audience='可见',
                 story_time='待定', participants=[dict(start=text.index(name), excerpt=name, role=role, identity_id=key)
                    for name, role, key in [('林渡', '递交者', 'p'), ('铜表', '被递交物', 'w')]])
    old = dict(start=0, excerpt=text, source='p', target='w', code='owns', scope='现实', event_links=[ref],
               period=dict(change='observed', when='2024年1月1日'))
    if case == '既有误认':
        inputs.prior['events'] = [dict(is_fact=True,
            cognition=dict(when='2024年1月1日', start=start, end=start+6, excerpt='工程师的铜表',
                           truth=False, stance='误认', scope='现实'),
            participants=[dict(identity_id='e', role='认知中的物主', start=start, end=start+3),
                          dict(identity_id='w', role='认知中的物件', start=start+4, end=start+6)])]
    if case == '既有独占':
        prior, = read_relations(dict(relations=[dict(old, event_links=None, qualifiers=dict(share='全部'))]), inputs)
        prior.pop('pending_review')
        inputs.prior['relations'] = [prior]
    new = dict(old, source='e', event_links=[dict(ref, source_start=start)])
    if case == '时间不符':
        new['period'] = dict(change='observed', when='次日')
    findings = [dict(claim=old, kind='转交', reason='只能证明递出', counter=[])]
    if case != '只排除':
        findings.append(dict(claim=new, kind='代管' if case == '受托' else '客观归属', reason='核对所属',
                             owner_anchor=dict(start=start, excerpt='工程师'),
                             counter=[dict(start=0, excerpt=text)] if case == '反证' else []))
    batches = FactBatches(inputs)
    batches.submit(json.dumps(dict(events=[event], relations=[old])))
    result = restore_owner(batches, json.dumps(dict(findings=findings)))
    relation, = result.relations
    assert relation['source'] == ('e' if case == '正例' else 'p')
    assert bool(relation.get('pending_review')) == (case != '正例')
    assert len(result.events[0].participants) == (3 if case == '正例' else 2)


@pytest.mark.parametrize('denied', [True, False])
def test_independent_review_must_compare_other_claims(denied):
    from app.services.chapters.story_analysis import FactBatches
    from app.services.chapters.ownership_evidence import review_candidates
    from .test_chapter_relations import chapter, LINK

    day = '2024年1月1日'
    first = day + '林渡独占铜表。'
    other = day + ('林渡不拥有铜表。' if denied else '阿旧独占铜表。')
    inputs = chapter(first + other)
    start = len(first) + len(day)
    if denied:
        inputs.identities[0]['aliases'] = [dict(start=start, end=start+2, excerpt='林渡')]
    else:
        inputs.identities.append(dict(inputs.identities[0], id='a', start=start, end=start+2, excerpt='阿旧', name='阿旧'))
    pos = start + other.index('铜表') - len(day)
    inputs.identities[1]['aliases'] = [dict(start=pos, end=pos+2, excerpt='铜表')]
    claim = dict(LINK, excerpt=first, qualifiers=dict(share='独占'), period=dict(change='observed', when=day))
    second = dict(LINK, excerpt=other, start=len(first), source='p' if denied else 'a',
                  period=dict(change='denied' if denied else 'observed', when=day))
    result = FactBatches(inputs).submit(json.dumps(dict(relations=[claim])))
    findings = [dict(claim=row, kind='客观归属', reason=row['excerpt'], counter=[]) for row in (claim, second)]
    review_candidates(inputs, result, json.dumps(dict(findings=findings)))
    assert result.relations[0].get('pending_review')
    assert not result.stages[0]['complete']
    assert len(result.relations) == 1
    both = FactBatches(inputs).submit(json.dumps(dict(relations=[claim, second])))
    assert all(row.get('review_reason') == 'exclusive' for row in both.relations)

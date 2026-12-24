"""T08、T14、T15 同一所指跨批与跨任务的反证。"""
import json

import pytest

from app.services.chapters.source_lookup import summarize
from app.services.chapters.story_analysis import FactBatches, merge_facts
from .test_chapter_relations import chapter

DAY = '2024年1月1日'
TEXT = DAY + '阿旧误认林渡拥有铜表。'


def claims(ids):
    owner = dict(start=0, excerpt=TEXT, code='owns', source=ids['林渡'], target=ids['铜表'],
                 scope='现实', period=dict(change='observed', when=DAY))
    view = dict(start=0, excerpt=TEXT, action='误认', nature='实际发生', story_time=DAY,
                layer='现实', audience='可见',
                participants=[dict(start=TEXT.index(name), excerpt=name, role=role, identity_id=ids[name])
                              for name, role in [('林渡', '认知中的物主'), ('铜表', '认知中的物件'), ('阿旧', '认知者')]],
                cognition=dict(start=13, excerpt='林渡拥有铜表', when=DAY, scope='现实', stance='误认',
                               basis=dict(start=11, excerpt='误认')))
    return owner, view


def test_existing_owner_preserved_and_conflict_located():
    inputs = chapter(TEXT)
    inputs.identities.append(dict(id='a', name='阿旧', start=9, end=11, excerpt='阿旧', attributes=dict(kind='person')))
    owner, view = claims({'林渡': 'p', '铜表': 'w', '阿旧': 'a'})
    original, = FactBatches(inputs).submit(json.dumps(dict(relations=[owner]))).relations
    original.pop('pending_review')
    inputs.prior = dict(relations=[dict(original)])
    current = dict(inputs.prior, classifications=inputs.classifications, identities=inputs.identities)
    result = FactBatches(inputs).submit(json.dumps(dict(events=[view]))).model_dump()
    merge_facts(current, result)
    assert summarize(current, TEXT)['relations'] == [original]
    assert not result['goal']['complete']
    assert dict(start=0, excerpt=TEXT, need='核对已采用的归属') in result['stages'][0]['questions']


@pytest.mark.parametrize("interrupted", [False, True])
def test_later_counterevidence_and_replay(interrupted):
    from uuid import uuid4
    from tests.simplification_baseline import workload
    from .controlled import CHAPTER, provider
    from .test_admission import execute

    replies = [(json.dumps(value), 'stop') for value in (
        dict(classifications=[dict(excerpt=TEXT, category='剧情正文')]),
        dict(identities=[dict(unit=1, name=name, excerpt=name, reason='直接出现',
                              attributes=dict(kind='object' if name == '铜表' else 'person'))
                         for name in ('林渡', '铜表', '阿旧')]))]
    with workload(iter(replies), worker_env={'JELLYFISH_SOURCE_AGENT': '1'},
                  provider_handler=provider) as (client, _, receipts, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=TEXT, expected_basis_version=read()['basis_version'])).raise_for_status()
        worker = launch()
        followup = {}

        def analyze(scope):
            task = execute(client, worker, client.post(CHAPTER + '/analysis/tasks', json=dict(
                request_id=str(uuid4()), scope=scope, basis_version=read()['basis_version'], **followup)))
            followup['followup'] = dict(task_id=task['task_id'], intent='reanalyze_with_new_budget')
            assert task['status'] == 'succeeded', task
            return task['result']

        analyze('classification')
        ids = {p['name']: p['id'] for p in analyze('identity_reading')['identity_reading']['identities']}
        owner, view = claims(ids)
        for key, batch in [('first', dict(relations=[owner])), ('later', dict(events=[view]))]:
            replies.append(([dict(type='function', id=key, function=dict(
                name='submit_facts', arguments=json.dumps(dict(body=json.dumps(batch)))))], 'tool_calls'))
        replies.append((json.dumps(dict(events=[view], relations=[owner])), 'stop'))
        if interrupted:
            from tests.simplification_baseline import stop
            stop(worker)
            accepted = client.post(CHAPTER + '/analysis/tasks', json=dict(
                request_id=str(uuid4()), scope='story_facts', basis_version=read()['basis_version'], **followup))
            assert launch(interrupt='return-2').wait(timeout=45) == 81
            assert len(receipts) == 4 and not read()['understanding'].get('relations')
            worker = launch()
            task = execute(client, worker, accepted)
            assert task['status'] == 'succeeded', task
            result = task['result']
            assert len(receipts) == 5
        else:
            result = analyze('story_facts')
        assert 'pending_review' in receipts[-2]['request']['messages'][-1]['content']
        assert '核实真实归属' in receipts[-1]['request']['messages'][-1]['content']
        assert not result['goal']['complete']
        relation, = result['relations']
        assert relation['review_reason'] == 'mistaken_ownership'
        assert len(result['events']) == len(result['stages'][0]['questions']) == 1
        saved = read()['understanding']
        assert saved['relations'] == [relation] and saved['events'] == result['events']


@pytest.mark.parametrize('action', ['拥有', '买下'])
def test_alias_links_earlier_day_without_reopening_later_change_or_other_item(action):
    from app.services.chapters.ownership_evidence import review_candidates
    from app.core.contracts.source_analysis import FactTarget
    from app.services.directing.errors import DirectingOutputError

    first = DAY + '小林拥有此表。'
    other = DAY + '小林拥有另表。'
    next_day = f'2024年1月2日小林{action}此表。'
    inputs = chapter(TEXT + first + other + next_day)
    owner, view = claims({'林渡': 'p', '铜表': 'w', '阿旧': 'a'})
    inputs.identities.append(dict(id='a', name='阿旧', start=9, end=11, excerpt='阿旧', attributes=dict(kind='person')))
    inputs.identities.append(dict(id='w2', name='另表', start=49, end=51, excerpt='另表', attributes=dict(kind='object')))
    inputs.identities[0]['aliases'] = [dict(start=i, end=i+2, excerpt='小林') for i in (29, 45, 61)]
    inputs.identities[1]['aliases'] = [dict(start=i, end=i+2, excerpt='此表') for i in (33, 65)]
    links = [dict(owner, start=20, excerpt=first), dict(owner, start=36, excerpt=other, target='w2'),
             dict(owner, start=52, excerpt=next_day, period=dict(change='started', when='2024年1月2日'))]
    batches = FactBatches(inputs)
    batches.submit(json.dumps(dict(relations=links)))
    result = batches.submit(json.dumps(dict(events=[view])))
    assert [r.get('review_reason') for r in result.relations] == ['mistaken_ownership', None, None]
    findings = [dict(claim=link, kind='客观归属', reason='另有原句', counter=[]) for link in links]
    review_candidates(inputs, result, json.dumps(dict(findings=findings)))
    assert [bool(row.get('pending_review')) for row in result.relations] == [True, False, False]
    assert result.events[0].cognition.stance == '误认'
    assert result.events[0].cognition.when == DAY
    inputs.fact_target = FactTarget(mode='selection', span=dict(start=0, end=20))
    scoped = FactBatches(inputs)
    scoped.submit(json.dumps(dict(events=[view])))
    with pytest.raises(DirectingOutputError):
        scoped.submit(json.dumps(dict(relations=links)))
    for changed in ([], [dict(owner, code='holds')], [dict(owner, scope='未知')], [dict(owner, basis='frame')]):
        revised = scoped.verify_replacement([view], changed)
        assert not revised.stages[0]['complete']
        assert revised.stages[0]['questions'] == [dict(start=13, excerpt='林渡拥有铜表', need='核实真实归属')]


def test_replay_does_not_merge_distinct_occurrences():
    inputs = chapter('林渡拥有铜表。灯亮。灯亮。上集回顾灯开了。')
    light = dict(start=7, excerpt='灯亮。', action='灯亮', nature='实际发生', layer='现实',
                 story_time='待定', audience='可见', participants=[])
    batches = FactBatches(inputs)
    batches.submit(json.dumps(dict(events=[light])))
    result = batches.submit(json.dumps(dict(events=[light, dict(light, start=10)])))
    assert [e.start for e in result.events] == [7, 10]
    recap = dict(start=13, excerpt='上集回顾灯开了。', viewpoint='上集回顾')
    amended = batches.submit(json.dumps(dict(events=[dict(light, accounts=[recap])])))
    current = {}
    merge_facts(current, result.model_dump())
    delta = amended.model_dump()
    merge_facts(current, delta)
    assert delta['goal']['adopted_events'] == [[7, 10]]
    merge_facts(current, delta)
    assert not delta['goal']['adopted_events']
    first, second = current['events']
    assert first['accounts'] == [dict(recap, end=21)] and not second.get('accounts')


def test_reanalysis_keeps_single_event_with_independent_cognition_decision():
    inputs = chapter(TEXT)
    inputs.identities.append(dict(id='a', name='阿旧', start=9, end=11, excerpt='阿旧', attributes=dict(kind='person')))
    _, view = claims({'林渡': 'p', '铜表': 'w', '阿旧': 'a'})
    result = FactBatches(inputs).submit(json.dumps(dict(events=[view]))).model_dump()
    decided = dict(result['events'][0], judgments=dict(cognition=dict(action='暂缓', reason='留待核对', pending_review=True)))
    current = dict(events=[decided])
    merge_facts(current, result)
    assert current['events'] == [decided]
    assert result['adopted_events'] == []


def test_review_promotes_the_same_automatic_evidence_once():
    from app.services.chapters.ownership_evidence import review_candidates
    from .test_chapter_relations import LINK

    inputs = chapter()
    current = {}
    pending = FactBatches(inputs).submit(json.dumps(dict(relations=[LINK])))
    merge_facts(current, pending.model_dump())
    assert current['relations'][0]['pending_review']
    explicit = dict(LINK, basis='story')
    checked = FactBatches(inputs).submit(json.dumps(dict(relations=[explicit, LINK])))
    support = dict(claim=explicit, kind='客观归属', reason='原文明确', counter=[])
    review_candidates(inputs, checked, json.dumps(dict(findings=[support])))
    assert len(checked.relations) == 1
    merge_facts(current, checked.model_dump())
    merge_facts(current, pending.model_dump())
    owner, = current['relations']
    assert not owner.get('pending_review')

    conflict = dict(owner, pending_review=True, review_reason='exclusive')
    current['relations'] = [conflict]
    merge_facts(current, checked.model_dump())
    assert current['relations'] == [conflict]

"""T01、T08、T19 同一物件的真实归属与仅经手者分别复核。"""
import json
from uuid import uuid4

import pytest

from tests.simplification_baseline import workload
from .controlled import CHAPTER, provider
from .test_admission import execute


@pytest.mark.parametrize('historic', [True, False])
def test_blind_reading_before_comparing_ownership(historic):
    line = '林渡代为保管工程师的眼镜。'
    thought = '阿旧相信工程师拥有眼镜。'
    raw = line + thought
    anchors = {'工程师': '工程师的', '眼镜': '的眼镜'}
    if historic:
        from .handover import inputs
        raw = inputs().raw_text
        line = '林渡把工程师的眼镜递给阿旧。'
        anchors.update(林渡='林渡把', 阿旧='给阿旧')
    replies = [(json.dumps(value), 'stop') for value in (
        dict(classifications=[dict(excerpt=raw, category='剧情正文')]),
        dict(identities=[dict(unit=1, name=name, excerpt=anchors.get(name, name), reason='直接出现',
                              attributes=dict(kind='object' if name == '眼镜' else 'person'))
                         for name in ('林渡', '工程师', '眼镜', '阿旧')]))]
    with workload(iter(replies), worker_env={'JELLYFISH_SOURCE_AGENT': '1'},
                  provider_handler=provider) as (client, _, receipts, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=raw, expected_basis_version=read()['basis_version'])).raise_for_status()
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
        owner = dict(start=raw.index(line), excerpt=line, code='owns', source=ids['工程师'], target=ids['眼镜'], scope='现实')
        keeper = dict(owner, source=ids['林渡'])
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

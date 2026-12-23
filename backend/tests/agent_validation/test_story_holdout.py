"""独立短章，先读依据再联合提取、按缺端查证、指定范围全面复核。"""
import json
from .story_scoring import Judgment, Rubric, score
from .test_owner_correction import feedback
from .story_holdout import execute


def test_holdout():
    run = execute()
    result = run.result['result']
    saved = run.after['understanding']
    assert result['goal']['complete'] and result['applied']
    assert result['events'] == saved['events']
    assert run.before['manual_decisions'] == run.after['manual_decisions']
    assert result['budget']['operation']['limits']['requests'] == 8
    assert len(run.requests) == 6
    first = feedback(run.requests[2], 'submit_events')['stage']
    assert first['verified_events'] == list(range(5))
    assert first['pending_relations'] == [[1, 0, 0]]
    assert feedback(run.requests[-1], 'edit_event')['stage']['ownership_reviews'][0]['stance'] == '误认'
    assert result['budget']['operation']['used']['corrections'] == 1
    assert all(json.loads(r['messages'][1]['content'])['raw_text'] == run.payload['raw_text']
               for r in run.requests)
    print(result['budget']['operation']['used'], '重复字数', len(run.payload['raw_text']) * 5)
    roles = frozenset([('林渡', 8, '递交者'), ('阿旧', 19, '接收方'), ('眼镜', 15, '被递交物')])
    expected = [('工程师在仓库内', 0), (('林渡交眼镜给阿旧保管', roles), 8), ('阿旧误认归属', 24),
                (('甲班小周说要取箱', frozenset([('person-41', 44, '说话者')])), 39),
                (('乙班小周说要锁门', frozenset([('person-54', 57, '说话者')])), 52),
                ((('工程师', 11), 'owns', ('眼镜', 15), '成立'), 8), (('阿旧', '林渡拥有眼镜'), 24),
                ('person-41', 44), ('person-54', 57), ('镜七', 36), ('镜七', 49)]
    rubric = Rubric('40-v2', '独立短章', tuple(frozenset([judgment(*v)]) for v in expected))
    scores = score(rubric, judgments(saved))
    assert scores.precision == scores.recall == 1


def judgment(value, start):
    return Judgment(value, '现在', '现实', frozenset([start]))


def judgments(saved):
    references = {r['start']: r['targets'][0] for r in saved['references'] if len(r['targets']) == 1}
    for event in saved['events']:
        assert (event['story_time'], event['layer']) == ('现在', '现实')
        start = event['start']
        people = {}
        roles = set()
        for person in event.get('participants', []):
            name = person['name']
            assert event['excerpt'].count(name) == 1
            position = start + event['excerpt'].index(name)
            resolved = references.get(position, name), position
            people[person.get('ref') or name] = resolved
            if person['role'] != '仅被谈论':
                roles.add((*resolved, person['role']))
        yield judgment((event['action'], frozenset(roles)) if roles else event['action'], start)
        for link in event.get('relations', []):
            yield judgment((people[link['subject']], link['kind'], people[link['target']], link['status']), start)
        for thought in event['beliefs']:
            yield judgment((thought['character'], thought['belief']), start)
    for reference in saved['references']:
        for target in reference['targets']:
            yield judgment(target, reference['start'])
    for row in saved['classifications']:
        if row['category'] == '剧本结构':
            yield judgment(row['excerpt'], row['start'])


def test_binding_and_role_changes_affect_score():
    from copy import deepcopy
    from .story_handover import story_candidate

    event = story_candidate()['classifications'][1]['events'][0]
    event.update(start=8, beliefs=[], excerpt=event['audience'])
    original = dict(events=[event], references=[], classifications=[])
    expected = Rubric('40-binding', '交接', tuple(frozenset([item]) for item in judgments(original)))
    for index, field, value in [(3, 'name', '林渡'), (1, 'role', '递交者')]:
        changed = deepcopy(original)
        changed['events'][0]['participants'][index][field] = value
        assert score(expected, judgments(changed)).recall < 1

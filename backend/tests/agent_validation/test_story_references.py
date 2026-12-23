"""T07、T25 逐处给定指代，仅验证章节消费。"""
from app.services.story_facts.coverage import Selection
from app.services.story_facts.events import check_event
from app.services.story_facts.references import Annotation, bind_references


def test_two_lins_and_omission():
    text = '林先生见林先生。他笑，他走，关门。'
    event = check_event(dict(event_id='e', action='见面', participants={
        'a': dict(roles=['笑者'], mentions=['a', 'smile']),
        'b': dict(roles=['离开者', '关门者'], mentions=['b', 'leave', 'close']),
    }))
    given = {
        'a': Annotation('v', [Selection('p', '林先生', 0)], 'one'),
        'b': Annotation('v', [Selection('p', '林先生', 4)], 'two'),
        'smile': Annotation('v', [Selection('p', '他', 8)], 'one'),
        'leave': Annotation('v', [Selection('p', '他', 11)], 'two'),
        'close': Annotation('v', [Selection('p', '关门'), Selection('p', '他', 11)], 'two'),
    }
    result = bind_references(text, {'p': (0, len(text))}, 'v', [event], given)
    people = result.ready['e'].participants
    assert (people['a'].identity_id, people['b'].identity_id) == ('one', 'two')
    assert result.locations['close'] == [(14, 16), (11, 12)]
    assert result.given == given


def test_two_stages_of_one_identity():
    text = '青年林渡把信交给老年林渡'
    event = check_event(dict(event_id='letter', action='递交', participants={
        'y': dict(roles=['递交者'], mentions=['young']),
        'o': dict(roles=['接收方'], mentions=['old']),
    }))
    result = bind_references(text, {'p': (0, len(text))}, 'v', [event], {
        'young': Annotation('v', [Selection('p', '青年林渡')], 'lin', stage='青年'),
        'old': Annotation('v', [Selection('p', '老年林渡')], 'lin', stage='老年'),
    })
    people = result.ready['letter'].participants
    assert people['y'].identity_id == people['o'].identity_id == 'lin'
    assert people['y'].roles == ['递交者'] and people['o'].roles == ['接收方']
    assert result.stages['letter'] == {'y': '青年', 'o': '老年'}
    assert result.locations == {'young': [(0, 4)], 'old': [(8, 12)]}


def test_only_dependent_facts_wait():
    text = '桌上有灯。蒙面人坐下。他拿走自己的手机。'
    events = [
        check_event(dict(event_id='room', action='桌上有灯')),
        check_event(dict(event_id='sit', action='坐下', participants={
            'masked': dict(roles=['行动者'], mentions=['mask'])})),
        check_event(dict(event_id='take', action='拿走', participants={
            'who': dict(roles=['行动者'], mentions=['he', 'self'])})),
    ]
    for version, identity, reason in [('v', None, 'unresolved'), ('old', 'a', 'stale'),
                                      ('v', 'a', None)]:
        given = {
            'mask': Annotation('v', [Selection('p', '蒙面人')], None, anonymous=True),
            'he': Annotation(version, [Selection('p', '他')], identity),
            'self': Annotation(version, [Selection('p', '自己')], identity),
        }
        result = bind_references(text, {'p': (0, len(text))}, 'v', events, given)
        assert result.ready['sit'].participants['masked'].identity_id is None
        assert 'room' in result.ready
        if reason:
            assert 'take' not in result.ready
            assert result.pending == {'take': {'he': reason, 'self': reason}}
        else:
            assert result.ready['take'].participants['who'].identity_id == 'a'


def test_new_evidence_does_not_overwrite_manual_decision():
    text = '他来了。又称林叔，年龄不符，疑为弟弟。'
    event = check_event(dict(event_id='arrival', action='来了', participants={
        'actor': dict(identity_id='confirmed', roles=['行动者'], mentions=['he'])}))
    clues = {'he': [Selection('p', quote) for quote in ('林叔', '年龄不符', '疑为弟弟')]}
    given = {'he': Annotation('v', [Selection('p', '他')], 'confirmed')}
    result = bind_references(text, {'p': (0, len(text))}, 'v', [event], given, clues=clues)
    assert result.questions == clues
    assert result.ready['arrival'].participants['actor'].identity_id == 'confirmed'
    given['he'] = Annotation('v', [Selection('p', '他')], 'other')
    review = bind_references(text, {'p': (0, len(text))}, 'v', [event], given)
    assert review.pending == {'arrival': {'he': 'conflict'}}
    assert event.participants['actor'].identity_id == 'confirmed'

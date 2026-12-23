"""T03 · 核对已辨明的行动边界，不推断原文语义。"""
import pytest

from app.services.story_facts.events import check_event


def test_one_handover_across_sentences_then_failed_call():
    delivery = check_event(dict(event_id='d', action='递交', outcome='接住',
                                accounts={'句1': {'detail': '伸手，递出'},
                                          '句2': {'detail': '接住'}}))
    call = check_event(dict(event_id='c', action='打电话', outcome='未接通',
                            accounts={'句2': {'detail': '随后拨号'}}))
    assert [a.detail for a in delivery.accounts.values()] == ['伸手，递出', '接住']
    assert (delivery.outcome, call.outcome) == ('接住', '未接通')


def test_each_delivered_item_has_one_unambiguous_destination():
    people = {
        'a': dict(identity_id='阿旧', roles=['接收方']),
        'g': dict(identity_id='眼镜', roles=['被递交物']),
        'k': dict(identity_id='钥匙', roles=['被递交物']),
    }
    shared = check_event(dict(event_id='both', action='递交', participants=people,
                              outcome='接住'))
    assert shared.delivery_targets() == {'g': 'a', 'k': 'a'}
    second = dict(identity_id='江涛', roles=['接收方'])
    mixed = check_event(dict(event_id='mixed', action='递交', participants={**people, 'j': second}))
    with pytest.raises(ValueError, match='分别'):
        mixed.delivery_targets()

    first = check_event(dict(event_id='one', action='递交', outcome='接住',
                             participants={'a': people['a'], 'g': people['g']}))
    other = check_event(dict(event_id='two', action='递交', outcome='未接住',
                             participants={'a': second, 'k': people['k']}))
    assert [(event.participants[item].identity_id, event.participants[target].identity_id,
             event.outcome) for event in (other, first)
            for item, target in event.delivery_targets().items()] == [
        ('钥匙', '江涛', '未接住'), ('眼镜', '阿旧', '接住')]


def test_recollections_share_an_accident_but_later_accident_is_distinct():
    first = check_event(dict(event_id='old', action='撞车', accounts={
        '第一章': dict(detail='撞车', viewpoint='甲'),
        '第三章': dict(detail='撞车', viewpoint='乙'),
    }))
    later = check_event(dict(event_id='new', action='撞车'))
    repeated = check_event(dict(event_id='knock', action='敲门', repetition='若干次'))
    assert {key: a.viewpoint for key, a in first.accounts.items()} == {'第一章': '甲', '第三章': '乙'}
    assert first.event_id != later.event_id
    assert repeated.repetition == '若干次'


def test_parallel_actions_keep_only_participating_members_and_parts():
    team = check_event(dict(event_id='team', action='撤离', time_ref='警报响起时',
                            participants={'group': dict(roles=['行动者'], identity_id='救援队')}))
    member = check_event(dict(event_id='member', action='拉动', time_ref='警报响起时',
                              participants={'a': dict(roles=['行动者'], identity_id='队员甲'),
                                            'b': dict(roles=['作用对象'], identity_id='门把手')}))
    assert member.time_ref == team.time_ref == '警报响起时'
    assert {p.identity_id for p in team.participants.values()} == {'救援队'}
    assert {p.identity_id for p in member.participants.values()} == {'队员甲', '门把手'}

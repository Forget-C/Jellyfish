"""S06a V1 只给定已核对的提及与关联，不从姓名或旧角色推断。"""
import pytest

from app.services.story_facts.events import check_event


@pytest.mark.parametrize('action', ['递交', '归还', '偷取'])
def test_action(action):
    # 林渡把眼镜递给阿旧。接收方不代表已接住。
    people = {
        'p3': dict(identity_id='林渡-1', roles=['递交者']),
        'p1': dict(identity_id='眼镜-2', roles=['被递交物']),
        'p2': dict(identity_id='阿旧-1', roles=['接收方']),
    } if action == '递交' else {}
    event = check_event(dict(event_id='e', action=action, participants=people))
    assert event.action == action
    if action == '递交':
        assert event.participants['p3'].roles == ['递交者']
        assert event.participants['p1'].roles == ['被递交物']
        assert event.participants['p2'].roles == ['接收方']


def test_shared_work_and_repeated_mentions():
    event = check_event(dict(event_id='carry', action='合力抬起', participants={
        'a': dict(roles=['指挥者', '搬抬者'], mentions=['m1', 'm3']),
        'b': dict(roles=['搬抬者'], mentions=['m2']),
    }))
    assert set(event.participants) == {'a', 'b'}
    assert event.participants['a'].mentions == ['m1', 'm3']
    assert event.participants['a'].roles == ['指挥者', '搬抬者']
    assert event.participants['b'].roles == ['搬抬者']


def test_absent_engineer_requires_independent_link():
    handover = dict(event_id='e', action='递交', participants={
        'engineer': dict(identity_id='id1'), 'glasses': dict(roles=['被递交物']),
    })
    with pytest.raises(ValueError, match='engineer'):
        check_event(handover)
    event = check_event(handover, associations=[('glasses', 'engineer')])
    assert event.participants['engineer'].model_dump(exclude_defaults=True) == {'identity_id': 'id1'}
    for invalid in [('engineer', 'unknown'), ('engineer', 'engineer')]:
        with pytest.raises(ValueError, match='关联'):
            check_event(handover, associations=[invalid])


def test_subject_is_optional_and_can_be_anonymous():
    assert not check_event(dict(event_id='e1', action='爆炸')).participants
    people = {'key': dict(roles=['作用对象'])}
    loss = check_event(dict(event_id='e2', action='失踪', participants=people))
    assert set(loss.participants) == {'key'}
    people['masked'] = dict(roles=['行动者'], mentions=['蒙面人-1'])
    theft = check_event(dict(event_id='e3', action='抢走', participants=people))
    assert theft.participants['masked'].identity_id is None
    assert theft.participants['masked'].mentions == ['蒙面人-1']


def test_legacy_owner_is_not_an_action_role():
    with pytest.raises(ValueError, match='所有权'):
        check_event(dict(event_id='e', action='递交', participants={'a': dict(roles=['所有者'])}))

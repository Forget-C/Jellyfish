"""T09、T26、T29。给定已采用事实，只核对用途，不启动下游制作。"""
import pytest

from app.services.chapters.fact_use import project_event


DAY = '2024年1月1日'
ACTION = dict(start=0, excerpt=DAY + '林渡递出眼镜给阿旧。', action='递出', nature='实际发生',
              layer='现实', story_time=DAY, audience='可见', restriction='暂不露出刻字',
              transfer=dict(ended='a', started='b', item='c'), participants=[
                  dict(start=start, excerpt=name, name=name, identity_id=key, role=role)
                  for key, name, role, start in [('a', '林渡', '递交者', 9), ('c', '眼镜', '被递交物', 13),
                                                ('b', '阿旧', '接收方', 16)]])
OWNER = dict(start=19, excerpt=DAY + '阿旧拥有眼镜。', source='b', target='c', code='owns',
             scope='现实', on_date='2024-01-01', period=dict(when=DAY, change='observed'),
             restriction='限家宴', decision=dict(action='补充适用限制', reason='饭后才可揭示'))


def test_independent_transfer_and_ownership_only_remove_their_own_questions():
    state = dict(events=[ACTION], relations=[OWNER], candidates=['秘密'], tools=['秘密'], raw_reply='秘密')
    action = project_event(state, 0, 'action')
    assert action.status == '可用' and action.restrictions == ['暂不露出刻字']
    assert '秘密' not in action.model_dump_json() and len(action.sources) == 1
    valid = project_event(state, 0, 'return')
    assert valid.status == '可用' and valid.restrictions == ['暂不露出刻字', '限家宴', '饭后才可揭示']
    assert valid.owner == 'b' and valid.item == 'c'
    assert valid.sources[-1].excerpt == OWNER['excerpt']
    for changes in [dict(source='a'), dict(scope='梦境'), dict(on_date='2024-01-02'),
                    dict(pending_review=True), dict(needs_review=True), dict(period=dict(change='ended')),
                    dict(on_date='2023-12-01', until_date='2024-01-01')]:
        state['relations'] = [dict(OWNER, **changes)]
        assert project_event(state, 0, 'return').status == '待核对'
        assert project_event(state, 0, 'action') == action
    state.update(relations=[OWNER], events=[dict(ACTION, judgments=dict(transfer=dict(pending_review=True)))])
    assert project_event(state, 0, 'return').status == '待核对'
    assert project_event(state, 0, 'action') == action


@pytest.mark.parametrize('stance', ['已知', '拒信', '相信', '遗忘', '怀疑', '明确不知情'])
def test_only_the_actual_actor_and_position_can_support_knowledge(stance):
    event = dict(ACTION, excerpt='傍晚阿旧' + stance + '林渡拥有眼镜。', story_time='傍晚', action=stance,
                 participants=[dict(start=2, name='阿旧', excerpt='阿旧', role='认知者', identity_id='b')],
                 cognition=dict(start=4+len(stance), excerpt='林渡拥有眼镜', basis=dict(start=4, excerpt=stance),
                                stance=stance, scope='午间'))
    event.pop('transfer')
    state = dict(events=[event])
    assert project_event(state, 0, 'knowledge', 'a').status == '无匹配'
    result = project_event(state, 0, 'knowledge', 'b')
    assert result.stance == stance and result.scope == '午间'
    assert (result.status == '可用') == (stance == '已知')
    event['judgments'] = dict(cognition=dict(pending_review=True))
    pending = project_event(state, 0, 'knowledge', 'b')
    assert pending.status == '待核对' and pending.questions and not pending.stance and not pending.sources
    assert project_event(state, 0, 'knowledge', 'a').status == '无匹配'


def test_changed_recipient_and_missing_sound_do_not_authorize_a_conclusion():
    people = [*ACTION['participants'][:2], dict(ACTION['participants'][2], identity_id='d', name='江涛', excerpt='江涛')]
    changed = dict(ACTION, participants=people, excerpt=ACTION['excerpt'].replace('阿旧', '江涛'))
    state = dict(events=[changed], relations=[OWNER])
    assert project_event(state, 0, 'return').status == '待核对'
    assert project_event(state, 0, 'action').status == '可用'
    state['events'] = [dict(ACTION, restriction='画面遮挡，缺少声音')]
    assert not project_event(state, 0, 'knowledge', 'b').sources
    assert '画面遮挡，缺少声音' in project_event(state, 0, 'action').restrictions


def test_adopted_script_basis_is_not_a_live_reference_to_the_chapter():
    state = dict(events=[dict(ACTION, participants=[dict(p) for p in ACTION['participants']])],
                 relations=[dict(OWNER, decision=dict(OWNER['decision']))])
    adopted = project_event(state, 0, 'return')
    before = adopted.model_dump()
    state['events'][0]['participants'][-1]['name'] = '江涛'
    state['relations'][0]['decision']['reason'] = '另待核实'
    state['relations'][0]['pending_review'] = True
    assert project_event(state, 0, 'return').status == '待核对'
    assert adopted.model_dump() == before


def test_outline_cannot_supply_owner_or_resolve_a_separate_uncertain_reference():
    unresolved = dict(ACTION, participants=[dict(ACTION['participants'][0], needs_review=True)])
    state = dict(events=[ACTION, unresolved], outline=dict(summary='阿旧是物主。', manual=True, events=[ACTION]),
                 candidates=[OWNER], raw_reply='原始回复', tools=['工具历史'])
    delivered = project_event(state, 0, 'action')
    assert delivered.status == '可用' and len(delivered.sources) == 1
    returned = project_event(state, 0, 'return')
    assert returned.status == '待核对' and not returned.owner and returned.questions
    assert returned.sources == delivered.sources
    for purpose in ('action', 'return', 'knowledge'):
        blocked = project_event(state, 1, purpose, 'a')
        assert blocked.status == '失效' and not blocked.sources and not blocked.participants
    assert project_event(state, 0, 'knowledge', 'b').status == '无匹配'

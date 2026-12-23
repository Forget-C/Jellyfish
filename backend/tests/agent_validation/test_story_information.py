"""T08、T09、T26 的结构化判断，人物与判断引用已核对。"""

import pytest

from app.services.story_facts.information import Judgment


def test_opposing_testimony_and_belief_do_not_settle_either_theft():
    for suspect, witness in (('林渡', '阿旧'), ('阿旧', '林渡')):
        claim = Judgment(content=f'{suspect}拿走钥匙', scope='昨夜', records=[
            dict(actor=witness, stance='肯定', time='今早', basis='证词'),
            dict(actor=suspect, stance='否认', time='今早', basis='辩解'),
            dict(actor='甲', stance='相信', time='今早', basis='独白'),
            dict(actor='乙', stance='怀疑', time='今早', basis='独白'),
        ])
        assert claim.truth is None
        assert [item.actor for item in claim.statements] == [witness, suspect]
        assert [item.stance for item in claim.cognition] == ['相信', '怀疑']


def test_only_supported_mistake_excludes_the_claim_without_assigning_an_owner_or_intent():
    claim = dict(content='林渡拥有眼镜', scope='交接')
    words = dict(actor='阿旧', time='此前', stance='肯定', basis='原话')
    thought = dict(actor='阿旧', time='此前', stance='相信', basis='以为')
    assert Judgment(**claim, records=[words, thought]).truth is None
    mistake = dict(thought, stance='误认', basis='原文明示误以为')
    result = Judgment(**claim, records=[words, mistake])
    assert result.truth is False
    assert result.statements[0].intent is None
    misleading = dict(words, intent='误导', intent_basis='自述目的')
    assert Judgment(**claim, records=[misleading], established=True, evidence='契约').truth
    with pytest.raises(ValueError):
        Judgment(**claim, records=[dict(words, intent='说谎')])
    with pytest.raises(ValueError):
        Judgment(**claim, records=[dict(mistake, basis='')])
    with pytest.raises(ValueError):
        Judgment(**claim, records=[mistake], established=True, evidence='契约')


def test_clarification_reaches_only_supported_listeners():
    words = dict(actor='林渡', time='午后', stance='否认', basis='澄清', addressed_to=['阿旧'])
    prior = dict(actor='阿旧', time='早上', stance='误认', basis='早间独白')

    def read(*listeners):
        return Judgment(content='林渡拥有眼镜', scope='早上', records=[
            prior, dict(words, listeners=listeners),
        ])

    audience = dict(actor='观众', channel='观众', basis='旁白', time='午后')
    partial = dict(actor='乙', channel='旁听', basis='门外', time='午后', fragment='眼镜')
    for claim in (read(), read(audience), read(partial)):
        assert [item.stance for item in claim.cognition] == ['误认']
    assert read(partial).statements[0].listeners[0].fragment == '眼镜'
    reply = dict(actor='阿旧', channel='明确回应', basis='复述原话', time='午后')
    for extra in ({}, dict(understood=True), dict(understood=False)):
        result = read(dict(reply, **extra))
        assert result.statements[0].listeners[0].heard
        assert len(result.cognition) == 1
    for choice, stance in [('接受', '不相信'), ('拒信', '拒信')]:
        result = read(dict(reply, understood=True, response=choice, response_basis='当面表态'))
        assert [(item.time, item.stance) for item in result.cognition] == [
            ('早上', '误认'), ('午后', stance)]
    with pytest.raises(ValueError):
        read(dict(audience, response='接受', response_basis='旁白'))


def test_recollection_keeps_original_viewpoint_and_separates_unknowns():
    report = dict(actor='乙', stance='肯定', time='次日', basis='转述', source='林渡')
    memory = dict(actor='甲', time='昨夜', basis='独白', source='甲', recalled_at='三日后')
    states = ['明确不知情', '怀疑', '遗忘', '恢复记忆', '原文留白', '本次未查清']
    for state in states:
        claim = Judgment(content='钥匙去向', scope='昨夜',
                         records=[report, dict(memory, stance=state)])
        assert claim.statements[0].source == '林渡'
        view, = claim.cognition
        assert (view.actor, view.time, view.recalled_at, view.basis) == ('甲', '昨夜', '三日后', '独白')
        assert view.stance == state
        assert claim.truth is None


def test_incomplete_or_unheard_clarification_cannot_establish_acceptance():
    for unsupported in (dict(channel='未听见'), dict(fragment='眼镜'), dict(understood=False),
                        dict(response_basis=None)):
        listener = dict(actor='甲', time='午后', basis='回答', channel='直接', understood=True,
                        response='接受', response_basis='确认')
        listener.update(unsupported)
        with pytest.raises(ValueError):
            Judgment(content='林渡拥有眼镜', scope='早上', records=[
                dict(actor='乙', stance='肯定', time='午后', basis='澄清', listeners=[listener])])

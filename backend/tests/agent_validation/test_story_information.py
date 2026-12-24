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


def test_review_requires_personal_reception_and_response_at_the_claimed_time():
    from app.services.story_facts.information import review_information

    claim = dict(content='工程师拥有眼镜', scope='交接')
    words = dict(actor='林渡', stance='肯定', time='午后', basis='当众澄清')
    reply = dict(actor='阿旧', time='傍晚', channel='直接', basis='听清', understood=True,
                 response='拒信', response_basis='摇头拒绝')
    source = Judgment(**claim, records=[dict(words, listeners=[
        dict(actor='乙', channel='旁听', time='午后', basis='路人听见'),
        dict(actor='阿旧', channel='直接', time='午后', basis='赶到', fragment='工程师'),
        reply, dict(reply, time='次日', response='接受', basis='重听', response_basis='点头承认'),
    ])])
    changed = dict(actor='阿旧', time='次日', stance='相信', basis='点头承认')
    proposal = Judgment(**claim, records=[
        dict(words, listeners=[dict(actor='阿旧', channel='直接', time='午后', basis='赶到')]),
        dict(changed, time='午后'), dict(changed, time='傍晚'), changed,
        dict(actor='阿旧', time='傍晚', stance='拒信', basis='摇头拒绝'),
    ])
    result = review_information(proposal, [source])
    assert result.unsupported == proposal.records[:3]
    assert result.sources == (source,)
    assert not review_information(source, [source]).unsupported


def test_review_keeps_opposing_claims_and_checks_independent_objective_support():
    from app.services.story_facts.information import review_information

    claim = dict(content='林渡拥有眼镜', scope='交接')
    speech = dict(actor='林渡', stance='肯定', basis='自称', time='午后')
    debate = Judgment(**claim, records=[
        speech, dict(speech, actor='乙', source='林渡', basis='转述'),
        dict(speech, actor='丙', stance='否认', basis='反驳'),
        dict(speech, actor='甲', stance='相信', basis='独白'),
        dict(speech, actor='丁', stance='猜测', basis='猜想'),
    ])
    objective = Judgment(**claim, records=[], established=True, evidence='契约')
    mistaken = Judgment(**claim, records=[dict(speech, actor='戊', stance='误认', basis='明示误认')])
    result = review_information(objective, [debate])
    assert result.objective == '缺少独立依据'
    assert result.sources == (debate,) and result.sources[0].truth is None
    assert review_information(debate, [debate, objective]).objective == '未提出'
    assert review_information(objective, [debate, objective]).objective == '有据'
    assert review_information(objective, [objective, mistaken]).objective == '冲突'
    assert review_information(mistaken, [objective]).objective == '冲突'
    assert review_information(objective.model_copy(update={'evidence': '自称'}),
                              [debate, objective]).objective == '缺少独立依据'


def test_review_does_not_backdate_disclosure_or_give_a_character_audience_knowledge():
    from app.services.story_facts.information import review_information

    claim = dict(content='钥匙在井底', scope='失踪当夜')
    late = dict(actor='阿旧', stance='已知', time='次日', basis='次日找到钥匙')
    disclosure = Judgment(**claim, established=True, evidence='后段旁白', records=[
        dict(actor='乙', time='当夜', stance='肯定', basis='独语', listeners=[
            dict(actor='观众', time='当夜', channel='观众', basis='旁白'),
            dict(actor='阿旧', time='当夜', channel='未听见', basis='已经离开'),
        ]), late,
    ])
    early = dict(late, time='当夜', basis='后段旁白')
    proposal = Judgment(**claim, records=[early, late])
    unrelated = [Judgment(**dict(claim, **change), records=[early]) for change in (
        dict(content='戒指在井底'), dict(scope='梦中'))]
    result = review_information(proposal, [*unrelated, disclosure])
    assert result.sources == (disclosure,)
    assert result.unsupported == (proposal.records[0],)
    assert result.questions == ('「后段旁白」能否支持阿旧在当夜对「钥匙在井底」（失踪当夜）的认知（已知）？',)

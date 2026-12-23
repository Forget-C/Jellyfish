"""S06a-08 合成输入，通过公开交接结果及剧情时间查询核对变化。"""
import pytest

from app.core.story_relations import Endpoint
from app.services.story_facts.handover import handover
from app.services.story_facts.periods import Period, StoryTime, relations_at
from app.services.story_facts.relations import chapter_relation

lin = Endpoint("林渡", "person")
jiu = Endpoint("阿旧", "person")
engineer = Endpoint("工程师", "person")
item = Endpoint("眼镜", "object")
owner = chapter_relation("owns", engineer, item)
held = chapter_relation("holds", lin, item)
received = chapter_relation("holds", jiu, item)
agreement, delivery, effect, later = [StoryTime(i, anchor="签约") for i in range(4)]


def test_completed_handover_changes_possession_only():
    result = handover("交接完成", delivery, lin, jiu, item, owner=owner)
    assert {p.relation for p in result.periods if p.present_immediately_before} == {owner, held}
    assert relations_at(result.periods, delivery) == {owner, received}
    assert Period(held, "ended", delivery) in result.periods


@pytest.mark.parametrize("action", ["打算交付", "递出未接住", "拒收", "掉地"])
def test_no_receipt(action):
    result = handover(action, delivery, lin, jiu, item, owner=owner)
    assert result.action == action
    assert relations_at(result.periods, delivery) == {owner}
    assert (Period(held, "ended", delivery) in result.periods) == (action == "掉地")


def test_acquisition_does_not_grant_title():
    found = handover("捡到", delivery, None, jiu, item)
    assert found.periods == (Period(received, "started", delivery),)
    borrowed = handover("借用交付", delivery, engineer, jiu, item, owner=owner)
    assert relations_at(borrowed.periods, delivery) == {owner, received}
    kept = handover("委托保管交付", delivery, lin, jiu, item)
    assert relations_at(kept.periods, delivery) == {received, chapter_relation("keeps", jiu, item)}
    assert not relations_at(kept.periods, later)


@pytest.mark.parametrize("deal", ["赠与", "买卖"])
def test_effect_replaces_only_named_title(deal):
    other = chapter_relation("owns", engineer, Endpoint("镜盒", "object"))
    worn = chapter_relation("wears", engineer, Endpoint("手套", "object"))
    history = [Period(link, "started", agreement, until=later) for link in (other, worn, owner)]
    for step, moment in [("约定", agreement), ("交付", delivery), ("生效", effect)]:
        history.extend(handover(deal + step, moment, engineer, jiu, item, owner=owner).periods)
    assert relations_at(history, agreement) == {owner, other, worn}
    assert relations_at(history, delivery) == {owner, other, worn, received}
    assert relations_at(history, effect) == {chapter_relation("owns", jiu, item), other, worn}


def test_uncertainty_stops_only_dependent_changes():
    unknown = handover("交接完成", delivery, lin, jiu, None, owner=owner)
    assert unknown.action == "交接完成"
    assert not unknown.periods
    assert unknown.pending == {"结束持有", "开始持有", "归属"}
    uncertain = chapter_relation("owns", engineer, item, basis="uncertain")
    result = handover("交接完成", delivery, lin, jiu, item, owner=uncertain)
    assert result.pending == {"归属"}
    assert relations_at(result.periods, delivery) == {received}
    assert Period(held, "ended", delivery) in result.periods
    with pytest.raises(ValueError):
        handover("赠与生效", effect, engineer, jiu, item, owner=held)
    with pytest.raises(ValueError):
        handover("买卖生效", effect, engineer, jiu, Endpoint("镜盒", "object"), owner=owner)


def test_long_custody_alone_does_not_establish_possession_or_title():
    result = handover("长期受托保管", later, lin, jiu, item)
    assert result.periods == (Period(chapter_relation("keeps", jiu, item), "continued", later),)
    with pytest.raises(ValueError):
        handover("交接完成", delivery, None, jiu, item)
    with pytest.raises(ValueError):
        handover("捡到", delivery, None, None, item)

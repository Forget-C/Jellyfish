import pytest

from app.core.story_relations import Endpoint
from app.services.story_facts.conflicts import Ownership, check_ownership
from app.services.story_facts.information import Cognition
from app.services.story_facts.periods import StoryTime
from app.services.story_facts.relations import chapter_relation


def claim(owner="林渡", item="眼镜1", day=0, stance=None, **scope):
    link = chapter_relation("owns", Endpoint(owner, "person"), Endpoint(item, "object"))
    thought = Cognition(actor="阿旧", time="后来回忆", stance=stance, basis="第二句") if stance else None
    return Ownership(link, StoryTime(day, anchor="交接", **scope), "第一句", thought)


def test_structured_contradiction_pauses_both_even_after_identity_confirmed():
    facts = {"关系": claim(), "看法": claim(stance="误认")}
    review = check_ownership(facts, identities={"工程师", "林渡", "阿旧", "眼镜1"})
    assert review.conflicts == {("关系", "看法"): facts["关系"].when}
    assert review.paused == {"关系", "看法"}
    assert not review.missing_identities
    assert not review.missing_endpoints


def test_mistake_excludes_only_that_ownership_and_belief_can_coexist():
    facts = {"看法": claim(stance="误认"), "后来": claim(day=1), "他物": claim(item="眼镜2"),
             "梦境": claim(layer="梦"), "共同甲": claim("工程师"), "共同乙": claim("同事")}
    ids = {"林渡", "眼镜1", "眼镜2", "工程师", "同事", "阿旧"}
    result = check_ownership(facts, identities=ids)
    assert not result.paused
    assert result.excluded == {"看法": facts["看法"].relation}
    belief = check_ownership({"看法": claim(stance="相信"), "关系": claim()}, identities=ids)
    assert not belief.paused and not belief.excluded


def test_incomplete_scope_and_unverified_reading_stay_distinct():
    facts = {"看法": claim(stance="误认", condition="下雨"), "缺条件": claim(),
             "缺时间": claim(day=None, condition="下雨"), "另条件": claim(condition="天晴"),
             "缺端": Ownership(None, claim().when, "仅有递交"),
             "自洽": Ownership(claim("同名林渡").relation, claim().when, "眼镜其实属于工程师")}
    result = check_ownership(facts, identities={"林渡", "阿旧", "眼镜1"})
    assert not result.conflicts
    assert result.pending_scope == {("缺条件", "看法"), ("缺时间", "看法")}
    assert result.missing_identities == {"自洽"}
    assert result.missing_endpoints == {"缺端"}
    assert result.paused == {"看法", "缺条件", "缺时间", "缺端", "自洽"}
    verified = check_ownership({"自洽": facts["自洽"]}, identities={"同名林渡", "眼镜1"})
    assert not verified.paused
    assert verified.semantic_unchecked == {"自洽"}


def test_non_ownership_and_empty_support_cannot_establish_conflicts():
    link = chapter_relation("holds", Endpoint("林渡", "person"), Endpoint("眼镜1", "object"))
    with pytest.raises(ValueError, match="拥有"):
        Ownership(link, claim().when, "递交")
    with pytest.raises(ValueError, match="依据"):
        Ownership(claim().relation, claim().when, " ")

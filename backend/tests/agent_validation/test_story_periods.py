from datetime import date

import pytest

from app.core.story_relations import Endpoint
from app.services.story_facts.relations import chapter_relation
from app.services.story_facts.periods import Period, StoryTime, relations_at


def day(n, **scope):
    return StoryTime(date(2025, 1, n), **scope)


def test_story_order_requires_shared_frame():
    assert day(3).compare(day(1)) == "after"
    assert StoryTime(-1, anchor="相遇").compare(StoryTime(1, anchor="相遇")) == "before"
    assert StoryTime(1, anchor="相遇").compare(StoryTime(1, anchor="重逢")) == "unknown"
    assert StoryTime(None).compare(day(1)) == "unknown"
    assert StoryTime(date(2025, 1, 1), date(2025, 1, 5)).compare(day(3)) == "overlap"
    for layer in ("回忆", "梦境", "转述", "计划", "假设", "平行线B"):
        assert day(1, layer=layer).compare(day(3)) == "unknown"
    assert day(1, condition="下雨").compare(day(3)) == "unknown"
    with pytest.raises(ValueError):
        StoryTime(1)
    with pytest.raises(ValueError):
        StoryTime(2, 1, anchor="相遇")


person = Endpoint("林渡", "person")
item = Endpoint("眼镜", "object")


def test_observations_and_changes_are_distinct():
    wears = chapter_relation("wears", person, item)
    seen = Period(wears, "observed", day(2))
    assert seen.start is None and seen.at(day(2)) == "present"
    assert seen.at(day(3)) == "unknown"
    removed = Period(wears, "ended", day(4))
    assert removed.start is None and removed.end == day(4)
    assert removed.present_immediately_before and removed.at(day(4)) == "absent"
    assert removed.at(day(1)) == "unknown"
    denied = Period(wears, "denied", day(4))
    assert not denied.present_immediately_before and denied.at(day(4)) == "absent"
    assert Period(wears, "continued", day(4)).present_immediately_before
    changed = Period(wears, "changed", day(4))
    assert changed.start is None and changed.at(day(4)) == "present"
    with pytest.raises(ValueError):
        Period(wears, "maybe", day(2))


def test_reemployment_preserves_gap_and_lost_boundary_does_not_extend_history():
    job = chapter_relation("employed", person, Endpoint("剧团", "group"))
    first = Period(job, "started", day(1), until=day(4))
    second = Period(job, "started", day(7))
    assert first.end == day(4) and second.start == day(7) and second.end is None
    history = [second, first]
    assert relations_at(history, day(2)) == {job}
    assert not relations_at(history, day(4))
    assert not relations_at(history, day(6))
    assert relations_at(history, day(7)) == {job}
    assert not relations_at(history, day(8))
    historical = Period(job, "started", day(1))
    assert relations_at([historical], day(1)) == {job}
    assert not relations_at([historical], day(5))
    with pytest.raises(ValueError):
        Period(job, "started", day(7), until=day(4))


def test_only_explicit_replacement_ends_a_coexisting_link():
    share = chapter_relation("owns", person, item, qualifiers={"share": "30%"})
    other = chapter_relation("owns", Endpoint("阿旧", "person"), item)
    early = Period(share, "started", day(1), until=day(6))
    joint = Period(other, "started", day(3))
    assert relations_at([early, joint], day(3)) == {share, other}
    sole = Period(other, "started", day(3), replaces=(share,))
    assert relations_at([sole, early], day(2)) == {share}
    assert relations_at([sole, early], day(3)) == {other}
    assert not relations_at([sole, early], day(4))
    assert relations_at([sole, Period(share, "started", day(5))], day(5)) == {share}
    dream = Period(other, "started", day(3, layer="梦境"), replaces=(share,))
    assert relations_at([dream, early], day(4)) == {share}

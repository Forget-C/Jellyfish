"""T13 共同原因与单纯先后。"""
import pytest

from app.services.story_facts.causes import Occurrence, Link, causes_of
from app.services.story_facts.periods import StoryTime


def point(ref, day, kind="event", accident="事故一", layer="现实"):
    return Occurrence(ref, kind, accident, StoryTime(day, anchor="启程", layer=layer))


heat = point("电池过热", 1, "state")
shutdown = point("关机", 2)


def test_sequence_does_not_establish_cause():
    sequence = Link((heat,), shutdown, "before")
    direct = Link((heat,), shutdown, "cause")
    assert causes_of(shutdown, [sequence]) == ()
    assert causes_of(shutdown, [sequence, direct]) == (direct,)


def test_required_pair_is_indivisible_and_alternatives_are_separate():
    enabled = point("保护开启", 1, "condition")
    pair = Link((heat, enabled), shutdown, "joint")
    alternatives = [Link((source,), shutdown, "possible") for source in (heat, enabled)]
    intent = [Link((heat,), shutdown, meaning) for meaning in ("motive", "purpose", "inferred", "necessary")]
    assert causes_of(shutdown, [pair, *alternatives, *intent]) == (pair,)
    for sources in ((heat,), (heat, heat), ()):
        with pytest.raises(ValueError):
            Link(sources, shutdown, "joint")
    with pytest.raises(ValueError):
        Link((heat,), shutdown, "influence")


def test_only_unaligned_links_need_review():
    concurrent = Link((point("撞击", 2),), shutdown, "cause")
    previous = Link((point("撞击", 1, layer="回忆"),),
                    point("关机", 2, accident="事故二", layer="回忆"), "cause")
    another = Link((heat,), point("关机", 2, accident="事故二"), "cause")
    reversed_order = Link((shutdown,), heat, "cause")
    uncertain = Link(previous.sources, shutdown, "cause")
    unknown = Link((point("撞击", None),), shutdown, "cause")
    links = [concurrent, previous, another, reversed_order, uncertain, unknown]
    assert [link for link in links if link.time_issue] == [reversed_order, uncertain, unknown]
    assert reversed_order.time_issue == "contradiction"
    assert uncertain.time_issue == "unknown"
    assert causes_of(shutdown, links) == (concurrent,)
    assert causes_of(previous.result, links) == (previous,)


def test_old_influence_requires_specific_support_and_trace_stops_at_each_step():
    from app.core.story_relations import Endpoint
    from app.services.story_facts.relations import chapter_relation
    from app.services.story_facts.causes import resolve_influence

    missed = point("错过电话", 3)
    first = Link((heat,), shutdown, "cause")
    second = Link((shutdown,), missed, "cause")
    links = [first, second]
    assert causes_of(missed, links) == (second,)
    assert causes_of(second.sources[0], links) == (first,)
    wears = chapter_relation("wears", Endpoint("甲", "person"), Endpoint("耳机", "object"))
    assert resolve_influence(first) == first
    assert resolve_influence(wears) == wears
    assert resolve_influence(first, wears) is None
    assert resolve_influence(Link((heat,), shutdown, "before")) is None
    assert resolve_influence() is None


def test_occurrence_needs_specific_reference_and_scope():
    for args in (("", "state", "一次"), ("甲", "person", "一次"), ("断电", "event", " ")):
        with pytest.raises(ValueError):
            Occurrence(*args, shutdown.when)
    with pytest.raises(ValueError):
        Link((shutdown,), shutdown, "cause")


def test_two_viewpoints_do_not_establish_a_shared_causal_guess():
    from app.services.story_facts.information import Judgment, review_information

    claim = dict(content='过热导致停机', scope='同一设备第二次停机')
    views = [Judgment(**claim, records=[dict(actor=actor, stance='猜测', basis=basis, time='事后')])
             for actor, basis in [('甲', '甲猜是过热'), ('乙', '乙也怀疑是过热')]]
    proposed = Judgment(**claim, records=[], established=True, evidence='甲猜是过热')
    assert review_information(proposed, views).objective == '缺少独立依据'
    assert all(view.truth is None for view in views)

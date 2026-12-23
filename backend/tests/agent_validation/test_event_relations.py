"""V1 合成事件，只核对已给定的关系依据与参与引用。"""
import pytest

from app.services.story_facts.event_relations import EventLink, check_links
from app.services.story_facts.events import Event


def handover(event_id="a", personally=False):
    participants = {
        "eng": dict(identity_id="id1", mentions=["工程师"], roles=["递交者"] if personally else []),
        "item": dict(roles=["被递交物"]),
        "jiu": dict(roles=["接收方"]),
    }
    if not personally:
        participants["lin"] = dict(roles=["递交者"])
    return Event(event_id=event_id, action="递交", participants=participants)


@pytest.mark.parametrize("personally", [False, True])
def test_owner_and_roles(personally):
    link = EventLink("a", "r", "owns", ("a", "eng"), ("a", "item"))
    report = check_links([handover(personally=personally)], [link, link],
                         kinds={("a", "eng"): "person", ("a", "item"): "object"})
    assert list(report.links) == [("a", "r")]
    ownership = report.links["a", "r"]
    assert ownership.read("item") == ("归…所有", "eng")
    assert ownership.status == "confirmed"
    people = report.events["a"].participants
    assert people["jiu"].roles == ["接收方"]
    assert people["eng"].roles == (["递交者"] if personally else [])
    if not personally:
        assert people["lin"].roles == ["递交者"]


def test_all_bad_ends_and_surviving_judgments():
    report = check_links([handover(), handover("b")], [
        EventLink("a", "1", "owns", target=("a", "item")),
        EventLink("a", "2", "holds", source=("a", "lin")),
        EventLink("b", "1", "owns"),
        EventLink("b", "2", "owns", ("a", "eng"), ("b", "item")),
        EventLink("b", "3", "owns", ("b", "工程师"), ("b", "id1")),
        EventLink("b", "4", "holds", ("b", "lin"), ("b", "item")),
    ])
    assert report.missing == {
        ("a", "1"): ("source",), ("a", "2"): ("target",),
        ("b", "1"): ("source", "target"), ("b", "2"): ("source",),
        ("b", "3"): ("source", "target"),
    }
    assert report.valid_ends["a", "1"] == {"target": "item"}
    assert report.valid_ends["a", "2"] == {"source": "lin"}
    assert list(report.links) == [("b", "4")]
    assert report.event_errors.keys() == {"a", "b"}  # 无有效联系支持零职责参与者


def test_legacy_ownership_cannot_support_participation_or_inherit_confirmation():
    report = check_links([handover()], [
        EventLink("a", "old", "所属", ("a", "item"), ("a", "eng")),
        EventLink("a", "named", "owns", "工程师", "眼镜"),
    ])
    assert report.links["a", "old"].status == "unknown_relation"
    assert report.links["a", "old"].source == "item"
    assert report.missing["a", "named"] == ("source", "target")
    assert "eng" in report.event_errors["a"]


def test_conflicting_references_and_self_link_do_not_hide_missing_ends():
    report = check_links([handover()], [
        EventLink("a", "dup", "owns", ("a", "eng"), ("a", "item")),
        EventLink("a", "dup", "owns", ("a", "lin"), ("a", "item")),
        EventLink("a", "self", "owns", ("a", "eng"), ("a", "eng")),
        EventLink("a", "missing", "owns"),
    ])
    assert not report.links
    assert report.link_errors.keys() == {("a", "dup"), ("a", "self")}
    assert report.missing["a", "missing"] == ("source", "target")

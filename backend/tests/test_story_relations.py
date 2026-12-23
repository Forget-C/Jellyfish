"""Public relation contract with synthetic participants only."""

import pytest

from app.core.story_relations import Endpoint, assess, relations


def test_catalog():
    catalog = relations()
    assert {item.category for item in catalog.values()} == {
        "kinship", "social", "organization", "ownership", "spatial", "composition", "other"
    }
    for item in catalog.values():
        assert item.source and item.target and item.forward and item.reverse
        assert item.sources and item.targets and "note" in item.qualifiers
    assert catalog["older_sibling"].reverse == "年长手足"
    assert relations("en")["owns"].forward == "owns"
    assert catalog["employed"].qualifiers == ("note", "position")
    assert catalog["owns"].source == "所有者"
    assert catalog["part_of"].source == "部件"
    assert catalog["connected"].chapter_only


def test_reading():
    elder = relations()["older_sibling"]
    assert elder.normalize("b", "a", reverse=True) == elder.normalize("a", "b")
    assert relations()["partner"].normalize("b", "a") == ("a", "b")
    assert relations()["mentor"].normalize("b", "a") == ("b", "a")
    assert relations()["unspecified_kin"].symmetric
    with pytest.raises(ValueError, match="endpoint"):
        elder.normalize("", "b")


PERSON = Endpoint("a", "person", "project", "1")
ITEM = Endpoint("b", "object", "project", "2")
KNOWN = dict(reusable=True, evidenced=True, approved=True)


@pytest.mark.parametrize("code", ["wears", "carries"])
def test_scope(code):
    assert assess(code, PERSON, ITEM, **KNOWN).scope == "chapter"
    assert assess(code, PERSON, ITEM, independent=False).scope == "state"
    assert assess("keeps", PERSON, ITEM, **KNOWN).scope == "project"
    assert assess("uses", PERSON, ITEM, **KNOWN, temporary=True).scope == "chapter"
    alias = Endpoint("c", "person", "project", "1")
    assert assess("partner", PERSON, alias, **KNOWN).scope == "chapter"
    assert assess("mentor", ITEM, PERSON, **KNOWN).rare
    assert not assess("mentor", Endpoint("d"), PERSON).rare


def test_invalid():
    with pytest.raises(ValueError, match="unknown"):
        assess("handover", PERSON, ITEM)
    with pytest.raises(ValueError, match="category"):
        assess("owns", PERSON, ITEM, category="other")
    with pytest.raises(ValueError, match="qualifier"):
        assess("owns", PERSON, ITEM, qualifiers={"invented": "yes"})
    with pytest.raises(ValueError, match="cross"):
        assess("owns", PERSON, Endpoint("d", "object", "elsewhere", "3"))
    with pytest.raises(ValueError, match="required"):
        assess("special", PERSON, ITEM)
    details = dict(name="结契", source_role="施术者", target_role="契物",
                   condition="月圆", evidence="第一章")
    assert assess("special", PERSON, ITEM, qualifiers=details, **KNOWN).scope == "project"


def test_distinct_meanings_and_project_requirements():
    catalog = relations()
    assert [catalog[key].forward for key in ("member", "employed", "subordinate")] == [
        "加入", "任职于", "隶属于"
    ]
    assert [catalog[key].forward for key in ("owns", "holds", "keeps", "uses", "manages", "controls")] == [
        "拥有", "持有", "保管", "使用", "管理", "控制"
    ]
    assert catalog["located"].forward == "位于"
    assert catalog["connected"].symmetric
    for field in KNOWN:
        assert assess("owns", PERSON, ITEM, **{**KNOWN, field: False}).scope == "chapter"
    with pytest.raises(ValueError, match="self loop"):
        assess("partner", PERSON, PERSON, **KNOWN)
    with pytest.raises(ValueError, match="endpoint"):
        assess("member", PERSON, None)
    assert assess("mentor", ITEM, PERSON, qualifiers={"note": "神剑收徒"}, **KNOWN).scope == "project"


@pytest.mark.parametrize("project,identity", [(" ", "2"), ("project", "\t"), ("project", "")])
def test_reject_blank_identifiers(project, identity):
    with pytest.raises(ValueError, match="identifier"):
        assess("owns", Endpoint("a", "person", project, "1"),
               Endpoint("b", "object", project, identity), **KNOWN)

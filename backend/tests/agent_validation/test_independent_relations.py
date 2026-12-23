import pytest

from app.core.story_relations import Endpoint
from app.services.story_facts.relations import chapter_relation, distinct_relations

engineer = Endpoint("p1", "person")
student = Endpoint("p2", "person")
glasses = Endpoint("g", "object")


def test_read_both_ways():
    link = chapter_relation("owns", engineer, glasses)
    assert link == chapter_relation("owns", glasses, engineer, reverse=True)
    assert link.read("p1") == ("拥有", "g")
    assert link.read("g") == ("归…所有", "p1")
    with pytest.raises(ValueError):
        link.read("p2")


def test_contacts_with_same_endpoints():
    assert chapter_relation("partner", engineer, student) == chapter_relation("partner", student, engineer)
    assert chapter_relation("mentor", engineer, student) != chapter_relation("mentor", student, engineer)
    codes = ("holds", "keeps", "uses", "wears", "manages", "controls")
    links = {chapter_relation(code, engineer, glasses) for code in codes}
    assert len(links) == 6
    assert chapter_relation("owns", engineer, glasses) not in links


def test_kinship_requires_more_than_address():
    assert chapter_relation("unspecified_kin", engineer, student).status == "confirmed"
    assert chapter_relation("unspecified_kin", engineer, student, basis="address").status == "pending"
    assert chapter_relation("unspecified_kin", engineer, student, basis="uncertain").status == "pending"


def test_space_and_composition():
    case = Endpoint("box", "object")
    located = chapter_relation("located", glasses, case)
    assert located != chapter_relation("part_of", glasses, case)
    assert chapter_relation("located", glasses, case, basis="frame").status == "outside_story"


def test_shared_property_does_not_imply_equal_shares():
    detailed = chapter_relation("owns", engineer, glasses, qualifiers={"share": "30%"})
    coarse = chapter_relation("owns", engineer, glasses)
    other = chapter_relation("owns", student, glasses)
    assert other.qualifiers == ()
    assert distinct_relations([detailed, coarse, other]) == {detailed, other}
    assert distinct_relations([other, coarse, detailed]) == {detailed, other}


def test_positions_and_organization():
    team = Endpoint("team", "group")
    org = Endpoint("company", "group")
    links = [chapter_relation("employed", engineer, team, qualifiers={"position": title})
             for title in ("工程师", "总监")]
    assert len(distinct_relations(links)) == 2
    assert chapter_relation("subordinate", team, org).read("team") == ("隶属于", "company")
    with pytest.raises(ValueError, match="unknown qualifier"):
        chapter_relation("subordinate", team, org, qualifiers={"position": "主管"})


def test_unknown_semantics_are_unresolved():
    link = chapter_relation("magic", engineer, glasses)
    assert link.status == "unknown_relation"
    assert link.code == "magic"
    with pytest.raises(ValueError, match="unknown relation"):
        link.read("p1")


def test_untyped_and_rare_are_separate_from_contradictions():
    assert chapter_relation("mentor", Endpoint("x"), student).status == "kind_pending"
    sword = Endpoint("sword", "object")
    rare = chapter_relation("mentor", sword, student, qualifiers={"note": "神剑收徒"})
    assert rare.status == "review"
    assert rare.read("sword") == ("指导", "p2")
    assert rare.qualifiers == (("note", "神剑收徒"),)
    with pytest.raises(ValueError, match="category mismatch"):
        chapter_relation("mentor", sword, student, category="ownership")


def test_special_meaning_requires_details_and_retains_direction():
    details = {"name": "共鸣", "source_role": "唤醒者", "target_role": "感应物",
               "condition": "满月", "evidence": "满月时工程师唤醒眼镜"}
    with pytest.raises(ValueError, match="special relation details"):
        chapter_relation("special", engineer, glasses)
    link = chapter_relation("special", engineer, glasses, qualifiers=details)
    assert dict(link.qualifiers) == details
    assert link.read("p1") == ("共鸣", "g")
    assert chapter_relation("共鸣", engineer, glasses).status == "unknown_relation"


def test_special_pair_reads_the_same_from_either_side():
    details = {"name": "双生契", "role": "缔约人", "condition": "成年", "evidence": "成年后缔约"}
    link = chapter_relation("special_pair", engineer, student, qualifiers=details)
    assert link.read("p2") == ("双生契", "p1")

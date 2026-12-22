"""Independent story definition contract."""

import pytest

from app.core import story_attributes as story


def test_localized_kinds():
    zh = story.kinds()
    en = story.kinds("en")
    assert set(zh) == set(en) == {"person", "group", "creature", "place", "object", "other"}
    assert zh["person"] == "人物"
    assert en["person"] == "Person"


@pytest.mark.parametrize(
    "kind,single,multiple",
    [
        (None, "", ""),
        ("person", "origin species", "occupations personality_traits abilities"),
        ("group", "group_nature", "functions collective_traits"),
        ("creature", "species", "physiological_traits abilities"),
        ("place", "place_category", "environment_traits uses"),
        ("object", "model", "materials uses markings"),
        ("other", "category existence_mode", "properties"),
    ],
)
def test_declarations(kind, single, multiple):
    fields = story.attributes(kind)
    singles = {"kind", "display_name", "identification", "summary", *single.split()}
    multiples = {"aliases", "experiences", "identifying_traits", *multiple.split()}
    assert set(fields) == singles | multiples
    for code, field in fields.items():
        assert field.multiple == (code in multiples)
        assert field.required == (code in {"kind", "display_name", "category"})
        assert field.searchable and field.evidence == (
            "per_item" if field.multiple else "per_value"
        )
        assert field.value_type == ("option" if code == "kind" else "text")
        assert field.label != story.attributes(kind, "en")[code].label


def test_declared_value_constraints():
    for field, good, bad in [
        (story.Attribute("名"), "青", [" ", {}, "青" * 256]),
        (story.Attribute("色", value_type="option", options=("blue",)), "blue", ["red", ["blue"]]),
        (story.Attribute("真", value_type="boolean"), False, [0, "false"]),
        (
            story.Attribute("长", value_type="quantity", units=("cm",)),
            {"value": 0, "unit": "cm"},
            [
                1,
                {"value": True, "unit": "cm"},
                {"value": 1, "unit": "m"},
                {"value": float("inf"), "unit": "cm"},
                {"value": 1, "unit": "cm", "x": 1},
            ],
        ),
    ]:
        assert field.accepts(good)
        assert not any(field.accepts(value) for value in bad)


@pytest.mark.parametrize(
    "data,errors",
    [
        ({}, {"kind", "display_name"}),
        ({"kind": None}, set()),
        ({"kind": None, "species": "人"}, {"species"}),
        ({"kind": "unknown"}, {"kind"}),
        ({"kind": ["person", "group"]}, {"kind"}),
        ({"kind": "other"}, {"category"}),
        ({"kind": "other", "category": "待定"}, {"category"}),
        ({"kind": "other", "category": "时间裂隙"}, set()),
        ({"kind": "person"}, set()),
    ],
)
def test_required_values(data, errors):
    if data:
        data["display_name"] = "甲"
    assert set(story.validate(data).errors) == errors


def test_partial_values_and_reclassification():
    data = {
        "kind": "object",
        "display_name": "甲",
        "uses": ["照明"],
        "materials": ["铜", {"x": 1}, "铁"],
        "hidden": {"id": 1},
        "aliases": "灯",
    }
    result = story.validate(data)
    assert result.errors == {"materials[1]": "invalid", "hidden": "unknown", "aliases": "invalid"}
    assert result.values == {
        "kind": "object",
        "display_name": "甲",
        "uses": ["照明"],
        "materials": ["铜", "铁"],
    }
    changed = story.validate({**result.values, "kind": "place"})
    assert changed.errors == {"materials": "inapplicable"}
    assert changed.values == {"kind": "place", "display_name": "甲", "uses": ["照明"]}
    assert data["materials"] == ["铜", {"x": 1}, "铁"]

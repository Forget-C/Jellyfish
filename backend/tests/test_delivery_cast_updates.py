"""镜头交付按实际参与位置解析选角和用图。"""
from types import SimpleNamespace as Row
from uuid import uuid4

import pytest
from fastapi import HTTPException

from app.schemas.generation_canvas import (
    CanvasFixedSource, DeliveredAppearance, DeliveredShotBasis, ShotDesignCard,
)
from app.services.chapters.plan_appearances import _casting, updated_appearances
from app.services.chapters.plan_delivery import _check_continuity, _design_value, _restore_designs


def _appearance(file_id):
    return DeliveredAppearance(object_id="o", item_id="i", participant_id="p", look_id=None,
                               look_name="", card_id="description", name="林渡", position="", state="",
                               variation="", reference_file_id=file_id, reference_note="正面" if file_id else "")


def test_unavailable_plan_cast_requires_reselection():
    plan = Row(plan_cast={"hero": Row(unavailable=True, id="old", name="原演员")})
    use = Row(action_cast=None, scene_cast=None, character_id="hero", character_name="青年",
              look_photo_unavailable=False, look_photo=None, no_look_photo=False)
    with pytest.raises(HTTPException) as error:
        _casting(plan, use, None)
    assert error.value.status_code == 409
    use.scene_cast = Row(status="valid", character_id="hero", character_name="青年",
                         actor_id="new", actor_name="本场演员")
    assert _casting(plan, use, None).actor_id == "new"


def test_explicit_omission_then_return_to_scene_image():
    use = Row(scene_id="s", item_id="i", participant_id="p", action_cast=None, scene_cast=None,
              character_id=None, look_id=None, review_reason=None)
    scene = Row(id="s", participants=[], items=[Row(id="i")])
    plan = Row(structured_script=Row(scenes=[scene]),
               object_designs=[Row(scene_id="s", object_id="o", choice=None, look_id=None,
                                   reference_file_id="image", reference_note="正面")],
               production_objects=[Row(id="o", source="person", uses=[use])])
    player = Row(participant_id="p", reference="none")
    shot = Row(item_ids=["i"], staging=Row(players=[player]))
    row = _appearance("image")
    basis = Row(appearances=[row])
    basis.appearances = updated_appearances(plan, basis, shot)
    assert basis.appearances[0].reference_file_id is None
    assert basis.appearances[0].reference_note == ""
    player.reference = None
    restored = updated_appearances(plan, basis, shot)[0]
    assert (restored.reference_file_id, restored.reference_note) == ("image", "正面")


@pytest.mark.parametrize("link", ["item", "plan", "scene", "add_scene", "remove_scene", "prop"])
def test_related_cast_changes_must_be_applied_together(link):
    """只选一镜不能漏掉同一方案选角的另一处变化，无关失效镜头不阻挡。"""
    use = Row(scene_id="s", item_id="i", participant_id="p", action_cast=None, scene_cast=None,
              character_id="hero", character_name="青年", look_id=None, review_reason=None,
              look_photo_unavailable=False, look_photo=None, no_look_photo=False)
    scene = Row(id="s", participants=[], items=[Row(id="i")])
    plan = Row(structured_script=Row(scenes=[scene], recipient_edits=[], conversion=None), direction=None,
               shot_issues=[], shot_timing={}, plan_cast={"hero": Row(id="b", name="换角", unavailable=False)},
               object_designs=[], production_objects=[Row(id="o", source="person", uses=[use])])
    row = _appearance(None)
    shots = {key: Row(id=key, source_ranges={}, beats=[], staging=None, duration=2,
                      item_ids=["i" if key != "other" else "j"]) for key in ("a", "b", "other")}
    fixed = Row(shot_basis={key: Row(shot=shot, timing=None, appearances=[row]) for key, shot in shots.items()})
    if link != "item":
        other_item = "k"
        scene.items.append(Row(id=other_item))
        plan.production_objects[0].uses.append(Row(**{**vars(use), "item_id": other_item}))
        shots["b"].item_ids = [other_item]
        fixed.shot_basis["b"].appearances = [row.model_copy(update={"item_id": other_item})]
        if link in {"scene", "remove_scene"}:
            for position in plan.production_objects[0].uses:
                position.scene_cast = Row(status="valid", character_id="hero", character_name="青年",
                                          actor_id="a", actor_name="原演员")
        plan.plan_cast["hero"] = Row(id="a", name="原演员", unavailable=False)
        for key in ("a", "b"):
            basis = fixed.shot_basis[key]
            basis.appearances = updated_appearances(plan, basis, shots[key])
        if link == "prop":
            for key in ("a", "b"):
                shots[key] = Row(**{**vars(shots[key]), "staging": Row(players=[], transfer=Row(prop="怀表"))})
        elif link == "add_scene":
            for position in plan.production_objects[0].uses:
                position.scene_cast = Row(status="valid", character_id="hero", character_name="青年",
                                          actor_id="b", actor_name="换角")
        elif link == "remove_scene":
            for position in plan.production_objects[0].uses:
                position.scene_cast = None
            plan.plan_cast["hero"] = Row(id="b", name="换角", unavailable=False)
        elif link == "scene":
            for position in plan.production_objects[0].uses:
                position.scene_cast.actor_id = "b"
        else:
            plan.plan_cast["hero"] = Row(id="b", name="换角", unavailable=False)
    history = {key: Row(shot_id=key, image_choices=[]) for key in shots}
    history["other"].image_choices = [Row(participant_id="invalid", span_id=None)]
    with pytest.raises(HTTPException) as error:
        _check_continuity(plan, fixed, history, shots, {"a"})
    assert error.value.status_code == 409 and "一起采用" in error.value.detail
    _check_continuity(plan, fixed, history, shots, {"a", "b"})


@pytest.mark.asyncio
@pytest.mark.parametrize("condition", ["valid", "unavailable", "legacy", "edited"])
async def test_undo_cast_and_independent_camera(monkeypatch, condition):
    shot_id = str(uuid4())
    basis = DeliveredShotBasis(scene={"id": "s"}, scene_number=1, items={"i": "进门"},
                               shot=dict(id=shot_id, item_ids=["i"], intent="出场", picture="进门",
                                         duration=2, technique="固定"), designs=[], continuity=[], carry=[],
                               appearances=[_appearance("original")])
    card = ShotDesignCard(id="a", shot_id=shot_id, design_requirements={"cinematography": "固定"})
    fixed = CanvasFixedSource.model_construct(shot_basis={"a": basis})
    document = Row(cards=[card], fixed_source=fixed)
    changes = {field: {"before": _design_value(document, "a", field)} for field in ("continuity", "camera")}
    basis.appearances = [_appearance("new")]
    card.design_requirements["cinematography"] = "推镜"
    for field, change in changes.items():
        change["after"] = _design_value(document, "a", field)
    if condition == "legacy":
        for snapshot in changes["continuity"].values():
            snapshot["value"].pop("appearances")
    elif condition == "edited":
        basis.appearances = [_appearance("manual")]

    async def check_image(_db, _chapter, file_id):
        assert file_id == ("new" if condition == "legacy" else "original")
        if condition == "unavailable":
            raise HTTPException(409, "无法核实原件")

    monkeypatch.setattr("app.services.studio.plan_references.require_plan_image", check_image)
    restored, skipped = [], []
    await _restore_designs(None, None, document, {"a": changes}, restored, skipped)
    assert restored == ["a"] and card.design_requirements["cinematography"] == "固定"
    assert bool(skipped) == (condition in {"edited", "unavailable"})
    expected = {"edited": "manual", "valid": "original"}.get(condition, "new")
    assert fixed.shot_basis["a"].appearances == [_appearance(expected)]
    assert str(fixed.shot_basis["a"].shot.id) == shot_id

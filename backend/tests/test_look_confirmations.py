"""制作角色公开写入契约必须携带核对依据。"""
import pytest
from pydantic import ValidationError

from app.api.v1.routes.studio.entities import DefaultActorRequest
from app.schemas.studio.character_looks import CharacterLookPatch


def test_cast_requires_original_actor_even_when_unassigned():
    with pytest.raises(ValidationError):
        DefaultActorRequest(actor_id=None)
    assert DefaultActorRequest(actor_id="a", expected_actor_id=None).expected_actor_id is None


def test_patch_requires_original_values():
    with pytest.raises(ValidationError):
        CharacterLookPatch(name="夏装")
    assert CharacterLookPatch(name="夏装", expected={"name": "工装"}).expected.name == "工装"

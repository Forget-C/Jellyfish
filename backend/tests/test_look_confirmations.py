"""制作角色公开写入契约必须携带核对依据。"""
import pytest
from pydantic import ValidationError

from app.api.v1.routes.studio.entities import DefaultActorRequest
from app.core.contracts.asset_prompts import AssetPromptAudit
from app.schemas.studio.character_looks import CharacterLookPatch


def test_cast_requires_original_actor_even_when_unassigned():
    with pytest.raises(ValidationError):
        DefaultActorRequest(actor_id=None)
    assert DefaultActorRequest(actor_id="a", expected_actor_id=None).expected_actor_id is None


def test_patch_requires_original_values():
    with pytest.raises(ValidationError):
        CharacterLookPatch(name="夏装")
    assert CharacterLookPatch(name="夏装", expected={"name": "工装"}).expected.name == "工装"


@pytest.mark.parametrize("extension", [
    {},
    {"look_image_id": "original"},
    {"actual_actor": {"id": "actor", "name": "江涛", "origin": "created"}},
])
def test_prompt_audit_preserves_only_populated_look_fields(extension):
    """未选择演员或原图时不扩展旧记录，其他显式空值保持原样。"""
    original = {
        "render_id": "render", "template_id": None, "template_version": None,
        "variables": {}, "execution_prompt": "工装", "reference_file_ids": [],
    }
    audit = AssetPromptAudit.model_validate({**original, **extension})
    assert audit.model_dump(mode="json") == {**original, **extension}

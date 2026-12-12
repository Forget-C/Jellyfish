"""Retired sound metadata is removed only from editable data, never execution evidence."""
import pytest
from app.schemas.generation_canvas import CanvasDocument


@pytest.mark.parametrize('model,fields', [('direction.dialogue', {'dialogue_id': 'line', 'version': 3}), ('direction.sound', {'production': 'postproduction'})])
def test_current_contract_rejects_retired_sound_fields(model, fields):
    """New edits cannot silently restore retired semantics."""
    with pytest.raises(ValueError):
        CanvasDocument(id='c', name='声音', cards=[{'id': 'card', 'type': model, **fields}])

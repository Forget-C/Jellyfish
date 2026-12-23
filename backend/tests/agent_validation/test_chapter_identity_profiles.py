"""V1 synthetic chapter identity contracts without a provider."""
import pytest
from pydantic import ValidationError

from app.schemas.source_explanations import SourceIdentity

VISITOR = dict(id='a', name='早到的林渡', start=0, end=2, excerpt='访客',
               source='manual', mentioned_only=False)


@pytest.mark.parametrize('profile', [
    dict(kind='person', origin='北方'), dict(kind='group'), dict(kind='creature'),
    dict(kind='place'), dict(kind='object'), dict(kind='other', category='独立意识'),
    dict(kind=None, identification='率先抵达'),
])
def test_shared_story_fields(profile):
    assert SourceIdentity(**VISITOR, attributes=profile).model_dump()['attributes'] == profile


@pytest.mark.parametrize('profile,field', [
    ({}, 'kind'), (dict(kind='people'), 'kind'), (dict(kind=['person', 'group']), 'kind'),
    (dict(kind='other'), 'category'), (dict(kind='other', category='待定'), 'category'),
    (dict(kind=None, origin='北方'), 'origin'), (dict(kind='place', species='猫'), 'species'),
    (dict(kind='person', display_name='另一个人'), 'display_name'),
])
def test_invalid_field_is_locatable(profile, field):
    with pytest.raises(ValidationError, match=field):
        SourceIdentity(**VISITOR, attributes=profile)


def test_chapter_editor_uses_current_shared_fields():
    """Keep offline draft choices synchronized without querying project records."""
    import json
    from pathlib import Path
    from app.core.story_attributes import attributes, kinds

    source = Path(__file__).resolve().parents[3] / 'front/src/pages/aiStudio/storyFields.json'
    fields = {key: dict(label=field.label, kinds=list(field.kinds), multiple=field.multiple)
              for kind in kinds() for key, field in attributes(kind).items()
              if key not in {'kind', 'display_name', 'aliases'}}
    assert json.loads(source.read_text(encoding='utf8')) == dict(kinds=kinds(), fields=fields)

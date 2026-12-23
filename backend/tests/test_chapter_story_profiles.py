"""Chapter-local identity profiles through the chapter API."""

from tests.chapter_save import save_chapter
from tests.directing.test_api import client_for
from tests.directing.test_store import database

CHAPTERS = '/api/v1/studio/chapters'
PATH = CHAPTERS + '/visitors'
PERSON = dict(id='a', name='林渡', start=0, end=2, excerpt='访客', source='manual',
              mentioned_only=False, attributes=dict(kind='person', identification='先到的人'))
DRAFT = dict(id='visitors', project_id='p1', index=2, title='夜行', raw_text='访客和医生。他走了。')


async def test_rename_preserves_distinct_sources_and_exclusion(tmp_path):
    async with database(tmp_path) as sessions, client_for(sessions) as api:
        doctor = dict(PERSON, id='b', start=3, end=5, excerpt='医生',
                      attributes=dict(kind='person', occupations=['医生']))
        guest = dict(PERSON, references=[dict(start=6, end=7, excerpt='他', targets=['a'],
                                               excluded=['b'])])
        created = await api.post(CHAPTERS, json=dict(DRAFT, source_identities=[guest, doctor]))
        assert created.status_code == 201, created.text
        renamed = [dict(guest, name='早到的林渡'), doctor]
        saved = await save_chapter(api, PATH, json=dict(source_identities=renamed))
        assert saved.status_code == 200, saved.text
        chapter = (await api.get(PATH)).json()['data']
        assert chapter['source_identities'] == renamed
        assert chapter['raw_text'] == DRAFT['raw_text']


async def test_older_editor_cannot_drop_profile_or_establish_identity_by_name(tmp_path):
    async with database(tmp_path) as sessions, client_for(sessions) as api:
        invalid = dict(PERSON, excerpt='林渡')
        rejected = await api.post(CHAPTERS, json=dict(DRAFT, source_identities=[invalid]))
        assert rejected.status_code == 422
        created = await api.post(CHAPTERS, json=dict(DRAFT, source_identities=[PERSON]))
        assert created.status_code == 201, created.text
        older = dict(PERSON, name='第一位访客')
        del older['attributes']
        response = await save_chapter(api, PATH, json=dict(source_identities=[older]))
        assert response.status_code == 422
        assert (await api.get(PATH)).json()['data']['source_identities'] == [PERSON]

"""通过只读预览、正式保存和章节重读验证身份调整。"""
from tests.chapter_save import save_chapter
from tests.directing.test_api import client_for
from tests.directing.test_store import database

PATH = '/api/v1/studio/chapters/ch1'
PREVIEW = PATH + '/identity-preview'
A = dict(id='a', name='兄长', start=0, end=1, excerpt='兄', source='manual', mentioned_only=False)
B = dict(id='b', name='客人', start=1, end=2, excerpt='弟', source='manual', mentioned_only=True,
         references=[dict(start=4, end=5, excerpt='中')])
MERGE = dict(source='b', target='a', reason='同一人使用两个称谓')


async def test_merge_preview_only_applies_on_matching_save(tmp_path):
    async with database(tmp_path) as sessions, client_for(sessions) as api:
        draft = dict(source_identities=[A, B], identity_changes=[MERGE])
        preview = await api.post(PREVIEW, json=draft)
        assert preview.status_code == 200, preview.text
        data = preview.json()['data']
        assert data['reason'] == MERGE['reason'] and data['evidence'] == [B, A]
        assert data['conflicts'] == []
        merged, = data['understanding']['identities']
        assert merged['aliases'][0]['excerpt'] == '弟'
        assert merged['references'] == B['references']
        assert not (await api.get(PATH)).json()['data']['source_identities']
        assert (await save_chapter(api, PATH, json=draft)).status_code == 409
        draft['identity_changes'] = [dict(MERGE, confirmation=data['confirmation'])]
        saved = await save_chapter(api, PATH, json=draft)
        assert saved.status_code == 200, saved.text
        chapter = (await api.get(PATH)).json()['data']
        assert chapter['source_identities'] == [merged]
        assert chapter['manual_decisions'][0]['reason'] == MERGE['reason']


async def test_merge_cannot_bypass_manual_exclusion_via_another_identity(tmp_path):
    async with database(tmp_path) as sessions, client_for(sessions) as api:
        c = dict(A, id='c', name='旁人', start=3, end=4, excerpt='店',
                 references=[dict(start=5, end=6, excerpt='交', excluded=['b'])])
        draft = dict(source_identities=[A, B, c], identity_changes=[MERGE])
        data = (await api.post(PREVIEW, json=draft)).json()['data']
        draft['identity_changes'] = [dict(MERGE, confirmation=data['confirmation']), dict(MERGE, source='c')]
        impact = (await api.post(PREVIEW, json=draft)).json()['data']
        assert impact['conflicts'] and impact['confirmation'] is None
        assert (await save_chapter(api, PATH, json=draft)).status_code == 409


async def test_new_draft_split_preserves_exclusion_and_rejects_invalid_origins(tmp_path):
    async with database(tmp_path) as sessions, client_for(sessions) as api:
        route = '/api/v1/studio/chapters'
        alias = dict(start=1, end=2, excerpt='弟')
        ref = dict(start=4, end=5, excerpt='中', excluded=['a'], targets=[], certainty='未知')
        change = dict(source='a', target='b', move=[alias], reason='两人同场')
        draft = dict(id='new', project_id='p1', index=2, title='夜行', raw_text='兄弟在店中交谈',
                     source_identities=[dict(A, aliases=[alias], references=[ref])], identity_changes=[change])
        preview = await api.post(route + '/identity-preview', json=draft)
        assert preview.status_code == 200, preview.text
        assert (await api.get(route + '/new')).status_code == 404
        for invalid in [[], [alias, alias], [dict(alias, excerpt='兄')]]:
            response = await api.post(route + '/identity-preview', json=dict(
                draft, identity_changes=[dict(change, move=invalid)]))
            assert response.status_code == 422
        change['confirmation'] = preview.json()['data']['confirmation']
        saved = await api.post(route, json=draft)
        assert saved.status_code == 201, saved.text
        first, second = saved.json()['data']['source_identities']
        assert first['references'][0]['excluded'] == ['a', 'b']
        assert second['excerpt'] == '弟'


async def test_merge_respects_excluded_mention_and_outdated_preview(tmp_path):
    async with database(tmp_path) as sessions, client_for(sessions) as api:
        ref = dict(start=1, end=2, excerpt='弟', excluded=['a'], targets=[], certainty='未知')
        draft = dict(source_identities=[dict(A, references=[ref]), B], identity_changes=[MERGE])
        preview = (await api.post(PREVIEW, json=draft)).json()['data']
        assert preview['conflicts'] and preview['confirmation'] is None
        draft['source_identities'] = [A, B]
        preview = (await api.post(PREVIEW, json=draft)).json()['data']
        draft['identity_changes'] = [dict(MERGE, confirmation=preview['confirmation'])]
        draft['source_identities'] = [dict(A, name='甲'), B]
        assert (await save_chapter(api, PATH, json=draft)).status_code == 409


async def test_split_moves_manual_reference_with_exact_evidence_and_keeps_name(tmp_path):
    async with database(tmp_path) as sessions, client_for(sessions) as api:
        alias = dict(start=1, end=2, excerpt='弟')
        ref = dict(start=4, end=5, excerpt='中', evidence=[alias], reason='明确指向弟弟')
        change = dict(source='a', target='b', move=[alias], reason='两人同场')
        draft = dict(source_identities=[dict(A, aliases=[alias], references=[ref])], identity_changes=[change])
        preview = (await api.post(PREVIEW, json=draft)).json()['data']
        first, second = preview['understanding']['identities']
        assert first['name'] == '兄长' and not first.get('references')
        assert second['references'] == [ref]


async def test_same_name_roles_move_together_without_coalescing(tmp_path):
    async with database(tmp_path) as sessions, client_for(sessions) as api:
        people = [A, B]
        edits = {person['id']: [dict(id=person['id'] + '-r', name='旅人', scope=person['name'], reason='登场',
                                     start=person['start'], end=person['end'], excerpt=person['excerpt'])]
                 for person in people}
        roles = dict(edits=edits)
        draft = dict(source_identities=people, role_changes=roles)
        roles['confirmation'] = (await api.post(PREVIEW, json=draft)).json()['data']['confirmation']
        assert (await save_chapter(api, PATH, json=draft)).is_success
        merge = dict(MERGE)
        request = dict(identity_changes=[merge])
        impact = (await api.post(PREVIEW, json=request)).json()['data']
        merge['confirmation'] = impact['confirmation']
        groups = impact['understanding']['story_roles']
        assert list(groups) == ['a']
        assert [role['id'] for role in groups['a']['roles']] == ['a-r', 'b-r']
        assert (await save_chapter(api, PATH, json=request)).is_success
        assert (await api.get(PATH)).json()['data']['understanding']['story_roles'] == groups


async def test_merge_must_not_erase_independently_confirmed_participants(tmp_path):
    async with database(tmp_path) as sessions, client_for(sessions) as api:
        shared = dict(start=4, end=5, excerpt='中', targets=['a', 'b'], reason='两人一同在场')
        draft = dict(source_identities=[A, dict(B, references=[shared])], identity_changes=[MERGE])
        impact = (await api.post(PREVIEW, json=draft)).json()['data']
        assert not impact['confirmation']
        assert impact['conflicts'][0]['reference']['excerpt'] == '中'


async def test_split_moves_stage_and_suspends_ambiguous_manual_action(tmp_path):
    async with database(tmp_path) as sessions, client_for(sessions) as api:
        alias = dict(start=1, end=2, excerpt='弟')
        ref = dict(start=5, end=6, excerpt='交', reason='两人都可能')
        edits = {'a': [dict(alias, id='stage', name='少年', scope='童年', reason='称呼')]}
        roles = dict(edits=edits)
        draft = dict(source_identities=[dict(A, aliases=[alias], references=[ref])], role_changes=roles)
        roles['confirmation'] = (await api.post(PREVIEW, json=draft)).json()['data']['confirmation']
        assert (await save_chapter(api, PATH, json=draft)).is_success
        change = dict(source='a', target='b', move=[alias], reason='两人同场')
        request = dict(identity_changes=[change])
        preview = (await api.post(PREVIEW, json=request)).json()['data']
        assert list(preview['understanding']['story_roles']) == ['b']
        change['confirmation'] = preview['confirmation']
        assert (await save_chapter(api, PATH, json=request)).is_success
        saved = (await api.get(PATH)).json()['data']
        pending, = saved['source_identities'][0]['references']
        assert pending['targets'] == [] and pending['certainty'] == '未知' and pending['needs_review']
        assert saved['manual_decisions'][-1]['evidence'][0]['references'] == [ref]


async def test_split_confirmation_cannot_overwrite_later_reference_or_text(tmp_path):
    async with database(tmp_path) as sessions, client_for(sessions) as api:
        original = (await api.get(PATH)).json()['data']
        alias = dict(start=1, end=2, excerpt='弟')
        ref = dict(start=4, end=5, excerpt='中', evidence=[alias], reason='明确指向弟弟')
        change = dict(source='a', target='b', move=[alias], reason='两人同场')
        person = dict(A, aliases=[alias], references=[ref])
        draft = dict(source_identities=[person], identity_changes=[change])
        impact = (await api.post(PREVIEW, json=draft)).json()['data']
        assert impact['confirmation']
        change['confirmation'] = impact['confirmation']
        revised = dict(person, references=[dict(ref, reason='另有证人')])
        for update in [dict(raw_text=original['raw_text'] + '。'), dict(source_identities=[revised])]:
            response = await save_chapter(api, PATH, json={**draft, **update})
            assert response.status_code == 409, response.text
            assert (await api.get(PATH)).json()['data'] == original

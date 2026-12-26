"""无模型 V1，通过正式章节与项目资料接口检查确认边界。"""
from uuid import uuid4

import pytest

from app.services.story_facts.publication import Access, Basis, review_access
from tests.chapter_save import save_chapter_sync as save_chapter
from tests.simplification_baseline import BACKEND, workload
from .controlled import CHAPTER as PATH

PEOPLE = '/api/v1/studio/projects/project/story-identities'


@pytest.mark.parametrize('phrase', ['工程师的眼镜', '工程师受托保管的眼镜'])
def test_identity_is_not_ownership(phrase):
    assert not (BACKEND / '.env').exists()
    with workload(iter([])) as (api, *_):
        raw = f'林渡把{phrase}递给阿旧。工程师在车间外。'
        people = [dict(id=str(i), name=name, start=raw.index(name), end=raw.index(name)+len(name),
                       excerpt=name, source='manual', mentioned_only=name == '工程师')
                  for i, name in enumerate(['林渡', '工程师', '眼镜', '阿旧'])]
        initial = save_chapter(api, PATH, json=dict(raw_text=raw, source_identities=people))
        assert initial.status_code == 200, initial.text

        def preview(**changes):
            return (api.post(PATH + '/identity-preview', json=dict(
                role_changes=dict(edits={}, **changes)))).raise_for_status().json()['data']

        def commit(**changes):
            result = preview(**changes)
            saved = save_chapter(api, PATH, json=dict(role_changes=dict(
                edits={}, confirmation=result['confirmation'], **changes)))
            assert saved.status_code == 200, saved.text
            return (api.get(PATH)).json()['data']['understanding']

        keys = [o['key'] for o in (preview(selections=[]))['evidence']]
        candidate = (api.post(PEOPLE, json=dict(request_id=str(uuid4()), expected_revision=0,
            attributes=dict(display_name='工程师', kind='person')))).raise_for_status().json()['data']
        match = {keys[1]: candidate['id']}
        def reject(duplicate):
            check = api.post(PATH + '/identity-preview', json=dict(
                role_changes=dict(edits={}, project_matches=duplicate)))
            assert check.status_code == 422 and '核对' in check.text

        other = {keys[0]: candidate['id']}
        reject({**other, **match})
        linked = commit(project_matches=match)
        reject(other)
        assert not linked.get('confirmations')
        assert linked['project_matches'][0]['project_identity_id'] == candidate['id']
        state = commit(selections=keys[:2], retain_in_chapter=True)
        assert state['project_matches'] == linked['project_matches']
        assert [o['name'] for o in state['confirmations']] == ['林渡', '工程师']
        assert [o['key'] for o in state['retained']] == keys[:2]
        assert state['identities'][1]['mentioned_only']
        # S04b 接收方按章内决定键传递同依据限制。这里不执行任何实际跨章读取或入图。
        chapter = api.get(PATH).json()['data']

        def basis(row):
            return Basis(chapter['id'], chapter['raw_text'], chapter['basis_version'],
                         row['owner'], row['kind'], frozenset({row['key']}))

        engineer = basis(state['confirmations'][1])
        access = Access(saved=engineer, current=None, draft=None, authorized=True,
                        retained=frozenset(map(basis, state['retained'])))
        assert review_access(engineer, access, '跨章').value == engineer
        for use in ('入图', '追加出处'):
            assert review_access(engineer, access, use).value is None
        assert not state.get('relations') and not state.get('events')
        assert (api.get(PEOPLE)).json()['data']['items'] == [candidate]


def test_no_graph_then_unique_then_ambiguous_no_link():
    assert not (BACKEND / '.env').exists()
    with workload(iter([])) as (api, *_):
        people = [dict(id=str(i), name='林渡', start=i*2, end=i*2+2, excerpt='林渡',
                       source='manual', mentioned_only=False) for i in range(3)]
        save_chapter(api, PATH, json=dict(raw_text='林渡林渡林渡', source_identities=people)).raise_for_status()
        route = PATH + '/identity-preview'
        rows = api.post(route, json=dict(role_changes=dict(edits={}, selections=[]))).json()['data']['evidence']
        for i, row in enumerate(rows):
            if i:
                api.post(PEOPLE, json=dict(request_id=str(uuid4()), expected_revision=0,
                    attributes=dict(display_name='林渡', kind='person'))).raise_for_status()
            original = api.get(PEOPLE).json()['data']
            assert len(original['items']) == i
            changes = dict(edits={}, selections=[row['key']])
            changes['confirmation'] = api.post(route, json=dict(role_changes=changes)).json()['data']['confirmation']
            wrong = dict(changes, retain_in_chapter=True)
            assert save_chapter(api, PATH, json=dict(role_changes=wrong)).status_code == 409
            save_chapter(api, PATH, json=dict(role_changes=changes)).raise_for_status()
            state = api.get(PATH).json()['data']['understanding']
            assert len(state['confirmations']) == i + 1
            assert not state.get('retained') and not state.get('project_matches')
            assert api.get(PEOPLE).json()['data'] == original

        match = {rows[0]['key']: original['items'][0]['id']}
        for invalid, code in [(dict(project_matches=match, selections=[]), 422),
                              (dict(project_matches={'missing': original['items'][0]['id']}), 422),
                              (dict(project_matches={rows[0]['key']: str(uuid4())}), 404)]:
            assert api.post(route, json=dict(role_changes=dict(edits={}, **invalid))).status_code == code


def test_split_returns_project_match_to_its_original_anchor():
    assert not (BACKEND / '.env').exists()
    with workload(iter([])) as (api, *_):
        people = [dict(id=str(i), name='林渡', start=i*2, end=i*2+2, excerpt='林渡',
                       source='manual', mentioned_only=False) for i in range(2)]
        save_chapter(api, PATH, json=dict(raw_text='林渡林渡', source_identities=people)).raise_for_status()
        person = api.post(PEOPLE, json=dict(request_id=str(uuid4()), expected_revision=0,
            attributes=dict(display_name='林渡', kind='person'))).raise_for_status().json()['data']
        route = PATH + '/identity-preview'
        options = api.post(route, json=dict(role_changes=dict(edits={}, selections=[]))).json()['data']
        roles = dict(edits={}, project_matches={options['evidence'][1]['key']: person['id']})
        draft = dict(role_changes=roles)
        roles['confirmation'] = api.post(route, json=draft).raise_for_status().json()['data']['confirmation']
        save_chapter(api, PATH, json=draft).raise_for_status()
        for change in [dict(source='1', target='0', reason='同一人'),
                       dict(source='0', target='2', reason='两人同场', move=[dict(start=2, end=4, excerpt='林渡')])]:
            request = dict(identity_changes=[change])
            change['confirmation'] = api.post(route, json=request).raise_for_status().json()['data']['confirmation']
            save_chapter(api, PATH, json=request).raise_for_status()
            match, = api.get(PATH).json()['data']['understanding']['project_matches']
            assert (match['owner'], match['start'], match['project_identity_id']) == (change['target'], 2, person['id'])
        assert api.get(PEOPLE + '/' + person['id']).json()['data'] == person


def test_restore_rechecks_each_project_match_without_reverting_the_project():
    assert not (BACKEND / '.env').exists()
    with workload(iter([])) as (api, *_):
        people = [dict(id=str(i), name=name, start=i*2, end=i*2+2, excerpt=name,
                       source='manual', mentioned_only=False) for i, name in enumerate(['林渡', '阿青'])]
        save_chapter(api, PATH, json=dict(raw_text='林渡阿青', source_identities=people)).raise_for_status()
        preview = PATH + '/identity-preview'
        options = api.post(preview, json=dict(role_changes=dict(edits={}, selections=[]))).json()['data']['evidence']
        matches = {}
        for row in options:
            person = api.post(PEOPLE, json=dict(request_id=str(uuid4()), expected_revision=0,
                attributes=dict(display_name=row['name'], kind='person'))).raise_for_status().json()['data']
            matches[row['key']] = person['id']
        changes = dict(edits={}, project_matches=matches)
        changes['confirmation'] = api.post(preview, json=dict(role_changes=changes)).json()['data']['confirmation']
        save_chapter(api, PATH, json=dict(role_changes=changes)).raise_for_status()
        merge = dict(source='1', target='0', reason='核对两个称谓')
        refused = api.post(preview, json=dict(identity_changes=[merge]))
        assert refused.status_code == 422 and '项目' in refused.text
        record = api.get(PATH + '/history').json()['data'][0]
        api.post(PEOPLE, json=dict(request_id=str(uuid4()), expected_revision=person['revision'],
            identity_id=person['id'], attributes=dict(display_name='青姐', kind='person'))).raise_for_status()
        project = api.get(PEOPLE).json()['data']
        save_chapter(api, PATH, json=dict(restore_record_id=record['id'])).raise_for_status()
        state = api.get(PATH).json()['data']['understanding']
        assert state['project_matches'] == record['understanding']['project_matches'][:1]
        assert state['pending_project_matches'] == record['understanding']['project_matches'][1:]
        differences = api.get(PATH + '/project-differences').raise_for_status().json()['data']
        assert [(d['kind'], d['value']) for d in differences] == [('一致', '林渡'), ('关联', '阿青')]
        assert api.get(PATH + '/history').json()['data'][1] == record
        assert api.get(PEOPLE).json()['data'] == project

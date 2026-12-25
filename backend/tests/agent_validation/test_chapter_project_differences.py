"""公开章稿、真实 Worker 和本地受控提供方，以项目重读检查精度保护。"""
import json
import os
from uuid import uuid4

import pytest

from tests.chapter_save import save_chapter_sync
from tests.isolated_mysql import TARGET_ENV
from .controlled import CHAPTER
from .test_fact_batches import facts_task


def test_unspecified_kin_preserves_supported_siblings():
    raw = '林渡和江涛是亲属。'
    api = None

    def prepare(client, before):
        nonlocal api
        api = client
        people = [dict(id=str(i), name=name, start=raw.index(name), end=raw.index(name)+2,
                       excerpt=name, source='manual', mentioned_only=False, attributes=dict(kind='person'))
                  for i, name in enumerate(['林渡', '江涛'])]
        client.patch(CHAPTER, json=dict(source_identities=people,
                                        expected_basis_version=before['basis_version'])).raise_for_status()

    with facts_task(raw, [], prepare=prepare, mysql=bool(os.getenv(TARGET_ENV))) as (_, analyze, _, _, replies, receipts):
        claim = dict(code='unspecified_kin', source='0', target='1', start=0, excerpt=raw,
                     scope='全剧', basis='story')
        replies.append((json.dumps(dict(relations=[claim])), 'stop'))
        task = analyze('story_facts')
        assert task['status'] == 'succeeded', task
        count = len(receipts)
        root = '/api/v1/studio/projects/project/'

        def post(path, **data):
            return api.post(path, json=data).raise_for_status().json()['data']

        def preview(**changes):
            return post(CHAPTER + '/identity-preview', role_changes=dict(edits={}, **changes))

        options = preview(selections=[])['evidence']
        targets = {option['key']: post(root+'story-identities', request_id=str(uuid4()), expected_revision=0,
                   attributes=dict(kind='person', display_name=option['name']))['id'] for option in options}
        first, second = targets.values()
        path = root + 'story-relations'
        existing = post(path, request_id=str(uuid4()), expected_revision=0, source_id=first, target_id=second,
                        semantic='sibling', scope='全剧', evidence='项目设定林渡和江涛是兄弟', confirmed_setting=True)
        changes = dict(project_matches=targets)
        confirmation = preview(**changes)['confirmation']
        save_chapter_sync(api, CHAPTER, json=dict(role_changes=dict(edits={}, confirmation=confirmation,
                                                                    **changes))).raise_for_status()
        rows = api.get(CHAPTER + '/project-differences').raise_for_status().json()['data']
        kin, = [row for row in rows if row['field'] == 'relation']
        assert kin['kind'] == '一致' and '兄弟' in kin['support'][0]
        assert kin['excerpt'] == raw and '保留' in kin['impact']
        assert api.get(path+'/'+first).json()['data']['items'] == [existing]
        assert len(receipts) == count


def test_one_review_per_relation_and_period():
    raw = '林渡和江涛是亲属，2001年1月1日起二人成为合伙人，2003年1月1日再合伙。林渡长期保管铜表，偶尔佩戴。'
    api = None

    def prepare(client, before):
        nonlocal api
        api = client
        people = [dict(id=str(i), name=name, start=raw.index(name), end=raw.index(name)+2,
                       excerpt=name, source='manual', mentioned_only=False, attributes=dict(kind='object' if i == 2 else 'person'))
                  for i, name in enumerate(['林渡', '江涛', '铜表'])]
        client.patch(CHAPTER, json=dict(source_identities=people,
                                        expected_basis_version=before['basis_version'])).raise_for_status()

    with facts_task(raw, [], prepare=prepare, mysql=bool(os.getenv(TARGET_ENV))) as (_, analyze, _, _, replies, _):
        kin = dict(code='unspecified_kin', source='0', target='1', start=0, excerpt=raw, scope='现实', basis='story')
        partner = dict(kin, code='partner', period=dict(change='started', when='2001年1月1日'))
        claims = [kin, dict(kin, source='1', target='0'), partner,
                  dict(partner, period=dict(change='started', when='2003年1月1日')),
                  dict(kin, code='mentor', basis='uncertain'),
                  dict(kin, code='keeps', target='2', restriction='长期'),
                  dict(kin, code='wears', target='2')]
        replies.append((json.dumps(dict(relations=claims)), 'stop'))
        task = analyze('story_facts')
        assert task['status'] == 'succeeded', task
        root = '/api/v1/studio/projects/project/'

        def post(path, **data):
            return api.post(path, json=data).raise_for_status().json()['data']

        def preview(**changes):
            return post(CHAPTER + '/identity-preview', role_changes=dict(edits={}, **changes))

        options = preview(selections=[])['evidence']
        targets = {}
        for option in options:
            attributes = dict(kind='object' if option['name'] == '铜表' else 'person', display_name=option['name'])
            targets[option['key']] = post(root+'story-identities', request_id=str(uuid4()), expected_revision=0,
                                          attributes=attributes)['id']
        changes = dict(project_matches=targets)
        confirmation = preview(**changes)['confirmation']
        save_chapter_sync(api, CHAPTER, json=dict(role_changes=dict(edits={}, confirmation=confirmation,
                                                                    **changes))).raise_for_status()
        path = CHAPTER + '/suggestion-decisions?project_id=project'
        rows = api.get(CHAPTER + '/project-differences').raise_for_status().json()['data']
        proposals = [row for row in rows if row['field'] == 'relation']
        assert sorted(row['semantic'] for row in proposals) == ['keeps', 'partner', 'partner', 'unspecified_kin']
        for row in proposals:
            post(path, token=row['token'], action='采用关系', reason='核对两端与适用范围')
            assert api.post(path, json=dict(token=row['token'], action='采用关系', reason='旧页')).status_code == 409
        left, right, watch = targets.values()
        edges = root + 'story-relations/'
        links = api.get(edges + left).json()['data']['items']
        assert len(links) == 4
        assert [edge for edge in links if edge['semantic'] != 'keeps'] == api.get(edges + right).json()['data']['items']
        kept, = api.get(edges + watch).json()['data']['items']
        assert (kept['semantic'], kept['condition'], kept['source_id']) == ('keeps', '长期', left)
        assert sorted(link['start_year'] for link in links if link['semantic'] == 'partner') == [2001, 2003]


@pytest.mark.parametrize('decision', ['keep', 'revise', 'exclude', 'missing', 'reassign'])
def test_formal_denial_only_suspends_same_period_and_condition(decision):
    raw = '2001年1月1日林渡和江涛并非合伙人。'
    api = None

    def prepare(client, before):
        nonlocal api
        api = client
        people = [dict(id=str(i), name=name, start=raw.index(name), end=raw.index(name)+2,
                       excerpt=name, source='manual', mentioned_only=False, attributes=dict(kind='person'))
                  for i, name in enumerate(['林渡', '江涛'])]
        client.patch(CHAPTER, json=dict(source_identities=people,
                                        expected_basis_version=before['basis_version'])).raise_for_status()

    with facts_task(raw, [], prepare=prepare, mysql=bool(os.getenv(TARGET_ENV))) as (_, analyze, _, _, replies, _):
        claim = dict(code='partner', source='0', target='1', start=0, excerpt=raw, scope='现实',
                     basis='story', period=dict(change='denied', when='2001年1月1日'))
        replies.append((json.dumps(dict(relations=[claim])), 'stop'))
        task = analyze('story_facts')
        assert task['status'] == 'succeeded', task
        root = '/api/v1/studio/projects/project/'

        def post(path, **data):
            return api.post(path, json=data).raise_for_status().json()['data']

        def preview(**changes):
            return post(CHAPTER + '/identity-preview', role_changes=dict(edits={}, **changes))

        options = preview(selections=[])['evidence']
        targets = {option['key']: post(root+'story-identities', request_id=str(uuid4()), expected_revision=0,
                   attributes=dict(kind='person', display_name=option['name']))['id'] for option in options}
        first, second = targets.values()
        path = root + 'story-relations'

        def relation(year, scope='现实'):
            return post(path, request_id=str(uuid4()), expected_revision=0, source_id=first, target_id=second,
                        semantic='partner', scope=scope, evidence='合伙协议', confirmed_setting=True,
                        start_year=year, end_year=year)

        contested, later, dream = relation(2001), relation(2003), relation(2001, '梦境')
        changes = dict(project_matches=targets)
        confirmation = preview(**changes)['confirmation']
        assert len(api.get(path+'/'+first).json()['data']['items']) == 3
        save_chapter_sync(api, CHAPTER, json=dict(role_changes=dict(edits={}, confirmation=confirmation,
                                                                    **changes))).raise_for_status()
        assert {row['id'] for row in api.get(path+'/'+first).json()['data']['items']} == {later['id'], dream['id']}
        url = root + 'story-evidence/relation/' + contested['id']
        fact = next(row for row in api.get(url).json()['data']['items'] if row['field'] == 'semantic')
        against = next(g for g in fact['groups'] if g['stance'] == 'against')
        assert api.post(url+'/source', json=dict(source=against['sources'][0], fact_id=fact['id'],
                     request_id=str(uuid4()), expected_count=0, withdrawn=True)).status_code == 409

        if decision == 'missing':
            support = next(g for g in fact['groups'] if g['stance'] == 'support')
            post(url+'/source', source=support['sources'][0], fact_id=fact['id'],
                 request_id=str(uuid4()), expected_count=0, withdrawn=True)
        elif decision != 'reassign':
            post(url+'/review', action=decision, fact_id=fact['id'], request_id=str(uuid4()),
                 expected_count=0, scope='现实', reason='重核原合伙协议')
        unaffected = {later['id'], dream['id']}

        def active():
            return {row['id'] for row in api.get(path+'/'+first).json()['data']['items']}

        assert active() == unaffected
        if decision == 'reassign':
            other = post(root+'story-identities', request_id=str(uuid4()), expected_revision=0,
                         attributes=dict(kind='person', display_name='林渡', identification='另一人'))
            correction = dict(correct_from=first, project_matches={options[0]['key']: other['id']})
            accepted = preview(**correction)['confirmation']
            save_chapter_sync(api, CHAPTER, json=dict(role_changes=dict(edits={}, confirmation=accepted,
                                                                        **correction))).raise_for_status()
        else:
            save_chapter_sync(api, CHAPTER, json=dict(raw_text='林渡和江涛一起散步。')).raise_for_status()
        assert active() == (unaffected | {contested['id']} if decision == 'keep' else unaffected)
        if decision == 'keep':
            for year, expected in [(2001, {contested['id'], dream['id']}), (2002, set()), (2003, {later['id']})]:
                periods = post(path+'/query', identity=first, year_from=year, year_to=year)['time_status']
                assert {key for key, status in periods.items() if status == 'match'} == expected
        if decision == 'revise':
            post(url+'/review', action='revise', fact_id=fact['id'], request_id=str(uuid4()),
                 expected_count=1, scope='现实', reason='反证撤回后再次确认原范围')
            assert active() == unaffected | {contested['id']}

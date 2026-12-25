"""公开章稿、真实 Worker 和本地受控提供方，以项目重读检查精度保护。"""
import json
import os
from uuid import uuid4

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

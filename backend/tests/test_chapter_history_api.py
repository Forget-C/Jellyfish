"""通过章节正式保存和只读历史接口验收。"""
from hashlib import sha256
from uuid import uuid4

import pytest

from tests.chapter_save import save_chapter
from tests.directing.test_api import client_for
from tests.directing.test_store import database

CHAPTERS = '/api/v1/studio/chapters'


async def test_creation_archives_saved_content(tmp_path):
    async with database(tmp_path) as sessions, client_for(sessions) as api:
        created = await api.post(CHAPTERS, json={
            'id': 'new', 'project_id': 'p1', 'index': 2, 'title': '夜行',
            'raw_text': '弟弟夜里过桥', 'condensed_text': '过桥',
            'source_explanations': [{'id': 'one', 'text': '桥已封闭', 'source_version': ''}]})
        assert created.status_code == 201, created.text
        response = await api.get(CHAPTERS + '/new/history')
        assert response.status_code == 200, response.text
        record, = response.json()['data']
        assert record['saved_at']
        assert record['title'] == '夜行'
        assert record['raw_text'] == '弟弟夜里过桥'
        assert record['condensed_text'] == '过桥'
        assert record['source_explanations'] == created.json()['data']['source_explanations']
        assert record['understanding'] is None
        assert record['manual_decisions'] == []
        assert created.json()['data']['manual_decisions'] == []


async def test_first_change_preserves_original_and_repeat_saves_do_not_duplicate(tmp_path):
    path = CHAPTERS + '/ch1'
    async with database(tmp_path) as sessions:
        async with client_for(sessions) as api:
            assert (await save_chapter(api, path, json={'title': '借钱', 'source_explanations': []})).status_code == 200
            assert (await api.get(path + '/history')).json()['data'] == []
            for title in ['离店', '离店', '回家']:
                assert (await save_chapter(api, path, json={'title': title})).status_code == 200
        async with client_for(sessions) as api:
            records = (await api.get(path + '/history')).json()['data']
            assert [r['title'] for r in records] == ['回家', '离店', '借钱']
            assert records[-1]['raw_text'] == '兄弟在店中交谈'
            assert [row["saved_by"] for row in records] == ["admin", "admin", None]
            assert records[-1]['understanding'] is None
            assert (await api.get(CHAPTERS + '/ch2/history')).json()['data'] == []


async def test_classifications_keep_overlapping_unicode_quotes_and_correct_independently(tmp_path):
    path = CHAPTERS + '/new'
    items = [
        dict(id='one', start=1, end=4, excerpt='黑衣人', category='剧情正文', keep=['对象提取'], exclude=[]),
        dict(id='two', start=1, end=7, excerpt='黑衣人是林渡', category='背景设定', keep=[], exclude=['场次划分']),
    ]
    async with database(tmp_path) as sessions, client_for(sessions) as api:
        created = await api.post(CHAPTERS, json={
            'id': 'new', 'project_id': 'p1', 'index': 2, 'title': '夜行',
            'raw_text': '🌙黑衣人是林渡。', 'source_classifications': items})
        assert created.status_code == 201, created.text
        assert created.json()['data']['source_classifications'] == items
        items[0]['category'] = '拍摄要求'
        updated = await save_chapter(api, path, json={'source_classifications': items})
        assert updated.status_code == 200, updated.text
        assert (await api.get(path)).json()['data']['source_classifications'] == items
        newest, original = (await api.get(path + '/history')).json()['data']
        assert newest['understanding']['classifications'] == items
        assert original['understanding']['classifications'][0]['category'] == '剧情正文'


async def test_classifications_reject_mismatched_quotes_and_conflicting_uses(tmp_path):
    item = dict(id='one', start=0, end=2, excerpt='兄弟', category='待定事项', question='是谁？')
    path = CHAPTERS + '/ch1'
    async with database(tmp_path) as sessions, client_for(sessions) as api:
        for items in [[dict(item, start=1)], [item, item],
                      [dict(item, keep=['对象提取'], exclude=['对象提取'])]]:
            response = await save_chapter(api, path, json={'source_classifications': items})
            assert response.status_code == 422, response.text
        assert (await api.get(path + '/history')).json()['data'] == []
        version = (await api.get(path)).json()['data']['basis_version']
        assert (await save_chapter(api, path, json={'source_classifications': [item]})).status_code == 200
        stale = await api.patch(path, json={'source_classifications': [], 'expected_basis_version': version})
        assert stale.status_code == 409
        assert (await save_chapter(api, path, json={'raw_text': '独自离开'})).status_code == 200
        saved, = (await api.get(path)).json()['data']['source_classifications']
        assert saved['question'] == '是谁？' and saved['excerpt'] == '兄弟'


async def test_rename_preserves_distinct_manual_identities_with_identical_mentions(tmp_path):
    path = CHAPTERS + '/new'
    identities = [
        dict(id='a', name='来客', mentioned_only=True, source='manual', start=1, end=4, excerpt='黑衣人'),
        dict(id='b', name='来客', mentioned_only=False, source='manual', start=6, end=9, excerpt='黑衣人'),
    ]
    async with database(tmp_path) as sessions, client_for(sessions) as api:
        created = await api.post(CHAPTERS, json={
            'id': 'new', 'project_id': 'p1', 'index': 2, 'title': '夜行',
            'raw_text': '🌙黑衣人？另黑衣人。', 'source_identities': identities})
        assert created.status_code == 201, created.text
        data = created.json()['data']
        assert data['source_identities'] == identities
        identities[0]['name'] = '林渡'
        update = dict(source_identities=identities, expected_basis_version=data['basis_version'])
        assert (await api.patch(path, json=update)).status_code == 200
        assert (await api.patch(path, json=update)).status_code == 409
        assert (await api.get(path)).json()['data']['source_identities'] == identities
        newest, original = (await api.get(path + '/history')).json()['data']
        assert newest['understanding']['identities'] == identities
        assert original['understanding']['identities'][0]['name'] == '来客'


async def test_manual_identities_reject_pronouns_and_invalid_evidence(tmp_path):
    path = CHAPTERS + '/ch1'
    async with database(tmp_path) as sessions, client_for(sessions) as api:
        item = dict(id='a', name='过客', mentioned_only=False, source='manual', start=0, end=3, excerpt='黑衣人')
        text = '黑衣人说他自己'
        for items in ([item, item], [dict(item, name=' ')], [dict(item, end=4)],
                      [dict(item, start=4, end=5, excerpt='他')],
                      [dict(item, start=5, end=7, excerpt='自己')]):
            response = await save_chapter(api, path, json={'raw_text': text, 'source_identities': items})
            assert response.status_code == 422, response.text
        assert (await api.get(path)).json()['data']['source_identities'] == []


async def test_save_rejects_changes_to_title_and_condensed_text_from_other_devices(tmp_path):
    path = CHAPTERS + '/ch1'
    async with database(tmp_path) as sessions, client_for(sessions) as api:
        for change in [{'title': '返乡'}, {'condensed_text': '回家'}]:
            version = (await api.get(path)).json()['data']['basis_version']
            assert (await save_chapter(api, path, json=change)).status_code == 200
            stale = await api.patch(path, json={'raw_text': '改稿', 'expected_basis_version': version})
            assert stale.status_code == 409, stale.text
            assert (await api.get(path)).json()['data']['raw_text'] == '兄弟在店中交谈'


async def test_retry_returns_original_receipts_after_later_changes(tmp_path):
    path = CHAPTERS + '/new'
    create = dict(id='new', project_id='p1', index=2, title='开场', request_id='create')
    async with database(tmp_path) as sessions, client_for(sessions) as api:
        original = (await api.post(CHAPTERS, json=create)).json()['data']
        update = dict(title='离场', expected_basis_version=original['basis_version'], request_id='save')
        saved = (await api.patch(path, json=update)).json()['data']
        assert (await save_chapter(api, path, json={'title': '重逢'})).status_code == 200
        assert (await api.post(CHAPTERS, json=create)).json()['data'] == original
        assert (await api.patch(path, json=update)).json()['data'] == saved
        assert (await api.get(path + '/receipts/save')).json()['data'] == saved
        assert (await api.post(CHAPTERS, json=dict(create, title='不同'))).status_code == 409
        assert (await save_chapter(api, path, json=dict(update, title='不同'))).status_code == 409
        assert [r['title'] for r in (await api.get(path + '/history')).json()['data']] == ['重逢', '离场', '开场']


async def test_creation_rechecks_project_position_after_another_device_created_chapter(tmp_path):
    async with database(tmp_path) as sessions, client_for(sessions) as api:
        body = dict(id='new', project_id='p1', index=1, title='抢占序号', request_id='create')
        stale = await api.post(CHAPTERS, json=body)
        assert stale.status_code == 409, stale.text
        assert (await api.get(CHAPTERS + '/new/receipts/create')).json()['data'] is None
        assert (await api.post(CHAPTERS, json=dict(body, index=2, request_id='retry'))).status_code == 201


async def test_aliases_keep_separate_conditions_and_local_mentions(tmp_path):
    path = CHAPTERS + '/ch1'
    text = '林先生。林医生。他。刚才说话的人。'
    title = dict(start=0, end=3, excerpt='林先生', conditions='医院，术前')
    doctor = dict(start=4, end=7, excerpt='林医生')
    first = dict(id='a', name='林渡', mentioned_only=False, source='manual', start=10, end=16,
                 excerpt='刚才说话的人', aliases=[title, doctor])
    second = dict(first, id='b', name='林父', aliases=[dict(title, conditions='家中')])
    async with database(tmp_path) as sessions, client_for(sessions) as api:
        result = await save_chapter(api, path, json={'raw_text': text, 'source_identities': [first, second]})
        assert result.status_code == 200, result.text
        assert (await api.get(path)).json()['data']['source_identities'] == [first, second]
        for invalid in [dict(start=8, end=9, excerpt='他'), dict(title, start=1)]:
            response = await save_chapter(api, path, json={'source_identities': [dict(first, aliases=[invalid])]})
            assert response.status_code == 422, response.text
        assert (await api.get(path)).json()['data']['source_identities'] == [first, second]


async def test_restore_only_from_same_chapter_then_edit_without_reviving_by_text(tmp_path):
    path = CHAPTERS + '/ch1'
    async with database(tmp_path) as sessions, client_for(sessions) as api:
        identity = dict(id='one', start=0, end=2, excerpt='兄弟', name='兄弟', source='manual', mentioned_only=True,
                        aliases=[dict(start=3, end=5, excerpt='店中')])
        assert (await save_chapter(api, path, json={'source_identities': [identity]})).status_code == 200
        record = (await api.get(path + '/history')).json()['data'][0]
        restore = {'restore_record_id': record['id']}
        assert (await save_chapter(api, CHAPTERS + '/ch2', json=restore)).status_code == 404
        await save_chapter(api, path, json={'source_identities': [], 'raw_text': '离店'})
        typed = await save_chapter(api, path, json={'raw_text': record['raw_text']})
        assert typed.json()['data']['source_identities'] == []
        before = (await api.get(path + '/history')).json()['data']
        for _ in range(2):
            result = await save_chapter(api, path, json=restore)
            assert result.json()['data']['source_identities'] == [identity]
        newest, *older = (await api.get(path + '/history')).json()['data']
        assert older == before
        assert newest['understanding'] == record['understanding']


async def test_reference_keeps_exact_action_and_checks_every_citation(tmp_path):
    path = CHAPTERS + '/ch1'
    text = '🌙林渡看他，扶桌。'
    mention = dict(start=1, end=3, excerpt='林渡')
    action = dict(start=6, end=8, excerpt='扶桌', reason='连续动作',
                  evidence=[mention, dict(start=3, end=4, excerpt='看')])
    first = dict(id='a', name='林渡', mentioned_only=False, source='manual', **mention, references=[action])
    async with database(tmp_path) as sessions, client_for(sessions) as api:
        result = await save_chapter(api, path, json={'raw_text': text, 'source_identities': [first]})
        assert result.status_code == 200, result.text
        for invalid in [dict(action, start=4), dict(action, evidence=[mention, dict(mention, end=4)])]:
            response = await save_chapter(api, path, json={'source_identities': [dict(first, references=[invalid])]})
            assert response.status_code == 422, response.text
        assert (await api.get(path)).json()['data']['source_identities'] == [first]


async def test_reference_keeps_distinct_decisions_per_occurrence(tmp_path):
    path = CHAPTERS + '/ch1'
    text = '甲乙队他们他们他们他们他他他'
    def identity(key, start):
        return dict(id=key, name=text[start], mentioned_only=False, source='manual',
                    start=start, end=start + 1, excerpt=text[start])

    refs = [
        dict(start=3, end=5, excerpt='他们', targets=['a', 'b'], origin='原文明示'),
        dict(start=5, end=7, excerpt='他们', targets=['c'], scope='群体本身'),
        dict(start=7, end=9, excerpt='他们', targets=['b'], scope='部分成员未知'),
        dict(start=9, end=11, excerpt='他们', targets=['a', 'b'], certainty='多候选', origin='模型推断'),
        dict(start=11, end=12, excerpt='他', targets=[], certainty='未知', excluded=['a']),
        dict(start=12, end=13, excerpt='他', targets=[], certainty='有意留白'),
        dict(start=13, end=14, excerpt='他', targets=['a'], concealed=True),
    ]
    items = [dict(identity('a', 0), references=refs), identity('b', 1), identity('c', 2)]
    async with database(tmp_path) as sessions, client_for(sessions) as api:
        response = await save_chapter(api, path, json={'raw_text': text, 'source_identities': items})
        assert response.status_code == 200, response.text
        assert (await api.get(path)).json()['data']['source_identities'] == items
        for invalid in [dict(targets=['missing']), dict(targets=['a', 'a']), dict(excluded=['a']),
                        dict(certainty='多候选'), dict(certainty='未知', concealed=True),
                        dict(scope='群体本身', targets=['a', 'b'])]:
            ref = dict(start=11, end=12, excerpt='他', **invalid)
            response = await save_chapter(api, path, json={'source_identities': [dict(items[0], references=[ref]), *items[1:]]})
            assert response.status_code == 422, response.text


async def test_reference_uncertainty_flows_through_cited_actions(tmp_path):
    path = CHAPTERS + '/ch1'
    actions = [dict(start=i, end=i+1, excerpt='他') for i in range(1, 4)]
    refs = [dict(actions[2], concealed=True, evidence=[actions[1]]), dict(actions[1], evidence=[actions[0]]),
            dict(actions[0], targets=[], certainty='有意留白')]
    item = dict(id='a', name='甲', mentioned_only=False, source='manual',
                start=0, end=1, excerpt='甲', references=refs)
    async with database(tmp_path) as sessions, client_for(sessions) as api:
        response = await save_chapter(api, path, json={'raw_text': '甲他他他', 'source_identities': [item]})
        assert response.status_code == 200, response.text
        actual = (await api.get(path)).json()['data']['source_identities'][0]['references']
        assert [ref.get('certainty') for ref in actual] == ['有倾向', '有倾向', '有意留白']
        assert actual[0]['concealed'] is True


async def test_direct_canvas_freezes_only_current_evidence(tmp_path):
    from uuid import uuid4
    from hashlib import sha256
    path = CHAPTERS + '/ch1'
    async with database(tmp_path) as sessions, client_for(sessions) as api:
        async def create():
            response = await api.post(path + '/canvases', params={'project_id': 'p1', 'request_id': str(uuid4())})
            return response.raise_for_status().json()['data']

        empty = await create()
        assert len(empty['document']['cards']) == 1
        text = '黑衣人来了'
        identity = dict(id='a', name='过客', mentioned_only=False, source='manual', start=0, end=3, excerpt='黑衣人')
        note = dict(id='one', text='来客是旧友', policy_version=2, source_version=sha256(text.encode()).hexdigest())
        (await save_chapter(api, path, json=dict(raw_text=text, source_identities=[identity],
                                         source_explanations=[note]))).raise_for_status()
        record = (await api.get(path + '/history')).json()['data'][0]
        first = await create()
        assert len(first['document']['cards']) == 1
        fixed = first['document']['fixed_source']
        assert fixed['source_identities'] == [identity]
        assert fixed['source_explanations'][0]['text'] == '来客是旧友'
        (await save_chapter(api, path, json=dict(source_identities=[dict(identity, name='林渡')]))).raise_for_status()
        second = await create()
        assert second['document']['fixed_source']['source_identities'][0]['name'] == '林渡'
        (await save_chapter(api, path, json=dict(source_identities=[dict(identity, needs_review=True)]))).raise_for_status()
        assert not (await create())['document']['fixed_source'].get('source_identities')
        (await save_chapter(api, path, json=dict(raw_text='次日。'))).raise_for_status()
        changed = (await create())['document']['fixed_source']
        assert not changed.get('source_identities') and not changed.get('source_explanations')
        (await save_chapter(api, path, json={'restore_record_id': record['id']})).raise_for_status()
        for canvas in (empty, first, second):
            response = await api.get('/api/v1/studio/generation-canvases/' + canvas['id'], params={'project_id': 'p1'})
            assert response.raise_for_status().json()['data']['document'] == canvas['document']
        saved = await api.put('/api/v1/studio/generation-canvases/' + empty['id'], params={'project_id': 'p1'},
                              json={'request_id': 'edit-old', 'expected_revision': empty['revision'],
                                    'document': dict(empty['document'], name='另一方案')})
        saved.raise_for_status()
        reopened = await api.get('/api/v1/studio/generation-canvases/' + empty['id'], params={'project_id': 'p1'})
        document = reopened.raise_for_status().json()['data']['document']
        assert document['name'] == '另一方案'
        assert document['fixed_source'] == empty['document']['fixed_source']


async def test_relocated_reference_retains_lost_evidence_but_cannot_invent_it(tmp_path):
    path = CHAPTERS + '/ch1'
    evidence = dict(start=2, end=4, excerpt='起身')
    ref = dict(start=5, end=6, excerpt='他', evidence=[evidence])
    item = dict(id='a', name='林渡', mentioned_only=False, source='manual',
                start=0, end=2, excerpt='林渡', references=[ref])
    async with database(tmp_path) as sessions, client_for(sessions) as api:
        initial = await save_chapter(api, path, json={'raw_text': '林渡起身。他走了。', 'source_identities': [item]})
        assert initial.status_code == 200, initial.text
        ref.update(start=3, end=4, evidence=[dict(evidence, needs_review=True)])
        changed = await save_chapter(api, path, json={'raw_text': '林渡。他走了。', 'source_identities': [item]})
        assert changed.status_code == 200, changed.text
        assert (await api.get(path)).json()['data']['source_identities'] == [item]
        ref['evidence'][0]['excerpt'] = '伪造'
        assert (await save_chapter(api, path, json={'source_identities': [item]})).status_code == 422


async def test_independent_plans_keep_adopted_understanding(tmp_path):
    path = CHAPTERS + '/ch1'
    first, second = [f'{path}/storyboard-drafts/{uuid4()}?project_id=p1' for _ in range(2)]
    body = dict(stage='configure', revision=0, source_version=sha256('兄弟在店中交谈'.encode()).hexdigest(),
                scenes=[dict(id='one', title='交谈', span=dict(start=0, end=7))])
    async with database(tmp_path) as sessions, client_for(sessions) as api:
        saved = await api.put(first, json=body)
        assert saved.status_code == 200, saved.text
        assert saved.json()['data']['stage'] == 'configure'
        item = dict(id='one', start=0, end=2, excerpt='兄弟', category='剧情正文', keep=[], exclude=[])
        updated = await save_chapter(api, path, json={'source_classifications': [item]})
        assert updated.status_code == 200, updated.text
        saved = await api.put(second, json=body)
        assert saved.status_code == 200, saved.text
        old = (await api.get(first)).json()['data']
        current = (await api.get(second)).json()['data']
        assert old['understanding_updated']
        assert old['adopted_understanding']['classifications'] == []
        assert not current['understanding_updated']
        assert current['adopted_understanding']['classifications'] == [item]
        revised = await api.put(first, json={**body, 'revision': old['revision'], 'stage': 'division', 'scenes': []})
        assert revised.status_code == 200, revised.text
        assert (await api.get(first)).json()['data']['adopted_understanding'] == old['adopted_understanding']
        assert (await api.get(second)).json()['data']['scenes'] == current['scenes']
        assert (await api.get(path)).json()['data']['source_classifications'] == [item]


async def test_narrative_ranges_preserve_references_and_exclusions(tmp_path):
    url = f'{CHAPTERS}/ch1/storyboard-drafts/{uuid4()}?project_id=p1'
    reference = dict(start=0, end=2)
    body = dict(stage='configure', revision=0, source_version=sha256('兄弟在店中交谈'.encode()).hexdigest(),
                scenes=[dict(id='one', title='兄弟', span=reference, selected=False),
                        dict(id='two', title='交谈', span=dict(start=5, end=7), references=[reference])],
                source_notes=[dict(id='skip', span=dict(start=2, end=5), category='excluded')])
    async with database(tmp_path) as sessions, client_for(sessions) as api:
        saved = await api.put(url, json=body)
        assert saved.status_code == 200, saved.text
        reopened = (await api.get(url)).json()['data']
        assert reopened['raw_text'] == '兄弟在店中交谈'
        assert reopened['scenes'][0]['selected'] is False
        assert reopened['scenes'][1]['references'] == [reference]
        assert reopened['source_notes'][0]['category'] == 'excluded'
        body['revision'] = reopened['revision']
        body['scenes'][1]['references'] = [dict(start=0, end=8)]
        assert (await api.put(url, json=body)).status_code == 422


async def test_plan_ambiguity_only_blocks_actor_choice_in_selected_scene(tmp_path):
    path = CHAPTERS + '/ch1'
    raw = '甲乙。他走了。他笑了。'
    refs = [dict(start=3, end=4, excerpt='他', targets=['a', 'b'], certainty='多候选',
                 evidence=[dict(start=0, end=2, excerpt='甲乙')]),
            dict(start=7, end=8, excerpt='他', targets=[], certainty='有意留白')]
    identities = [dict(id=key, name=raw[i], start=i, end=i+1, excerpt=raw[i], source='manual',
                       mentioned_only=False, references=refs if not i else []) for i, key in enumerate('ab')]
    async with database(tmp_path) as sessions, client_for(sessions) as api:
        saved = await save_chapter(api, path, json=dict(raw_text=raw, source_identities=identities))
        assert saved.status_code == 200, saved.text
        url = f'{path}/storyboard-drafts/{uuid4()}'
        query = '?project_id=p1'
        body = dict(stage='configure', revision=0, source_version=sha256(raw.encode()).hexdigest(),
                    scenes=[dict(id='one', title='离开', span=dict(start=0, end=7)),
                            dict(id='two', title='微笑', span=dict(start=7, end=len(raw)))])
        saved = await api.put(url + query, json=body)
        assert saved.status_code == 200, saved.text
        draft = (await api.get(url + query)).json()['data']
        assert draft['scene_blockers'] == {'one': {'ambiguity': '请先确定本场指代'}}
        blocked = await api.post(url + '/generate' + query, json=dict(revision=draft['revision'], scene_id='one'))
        assert blocked.status_code == 422 and '请先确定本场指代' in blocked.text
        other = f'{path}/storyboard-drafts/{uuid4()}'
        (await api.put(other + query, json=body)).raise_for_status()
        choice = dict(revision=draft['revision'], scene_id='one', scope='decision', question_id='3-4')
        for invalid in [dict(target='c'), dict(adaptation='路人'), dict(target='b', adaptation='路人')]:
            rejected = await api.put(url + '/context' + query, json=dict(choice, decision=invalid))
            assert rejected.status_code == 422
        for plan, decision in [(url, dict(target='a')), (other, dict(adaptation='路人', adapted=True))]:
            updated = await api.put(plan + '/context' + query, json=dict(choice, decision=decision))
            assert updated.status_code == 200, updated.text
        for plan, key, value in [(url, 'target', 'a'), (other, 'adaptation', '路人')]:
            reopened = (await api.get(plan + query)).json()['data']
            assert not reopened['scene_blockers']
            assert reopened['contexts']['one']['decisions']['3-4'][key] == value
        assert (await api.get(path)).json()['data']['raw_text'] == raw
        assert (await api.get(path)).json()['data']['source_identities'][0]['references'] == refs
        refs[0].update(targets=['b'], certainty='已确定')
        (await save_chapter(api, path, json=dict(source_identities=identities))).raise_for_status()
        for plan in [url, other]:
            preview = (await api.get(plan + '/sync-preview' + query)).json()['data']
            assert preview['direct'] == ['one']
            assert preview['conflicts'] == {'one': ['3-4']}
        sync = url + '/sync' + query
        command = dict(request_id=str(uuid4()), version=preview['version'], choices={'one': {'3-4': 'follow'}})
        assert (await api.post(sync, json=command)).status_code == 409
        command['version'] = (await api.get(url + '/sync-preview' + query)).json()['data']['version']
        assert (await api.post(sync, json=dict(command, choices={}))).status_code == 422
        refs[0].update(targets=['a'])
        (await save_chapter(api, path, json=dict(source_identities=identities))).raise_for_status()
        assert (await api.post(sync, json=command)).status_code == 409
        refs[0].update(targets=['b'])
        (await save_chapter(api, path, json=dict(source_identities=identities))).raise_for_status()
        formal = (await api.get(path)).json()['data']
        response = await api.post(sync, json=command)
        assert response.status_code == 200, response.text
        assert (await api.post(sync, json=command)).json()['data'] == response.json()['data']
        changed = dict(command, choices={'one': {'3-4': 'adapt'}})
        assert (await api.post(sync, json=changed)).status_code == 409
        synced = (await api.get(url + query)).json()['data']
        assert synced['revision'] == draft['revision'] + 2
        assert not synced['understanding_updated']
        assert not synced['contexts']['one'].get('decisions')
        assert (await api.get(other + query)).json()['data']['understanding_updated']
        keep = dict(request_id=str(uuid4()), version=preview['version'], choices={'one': {'3-4': 'adapt'}})
        retained = await api.post(other + '/sync' + query, json=keep)
        assert retained.status_code == 200, retained.text
        adopted = (await api.get(other + query)).json()['data']
        assert adopted['contexts']['one']['decisions']['3-4']['adaptation'] == '路人'
        assert not adopted['understanding_updated']
        assert (await api.get(path)).json()['data'] == formal
        assert not (await api.get(other + '/sync-preview' + query)).json()['data']['conflicts']



async def test_sync_preview_maps_formal_changes_and_preserves_draft(tmp_path):
    path = CHAPTERS + '/ch1'
    base = f'{path}/storyboard-drafts/{uuid4()}'
    query = '?project_id=p1'
    raw = '兄弟在店中交谈'
    body = dict(stage='configure', revision=0, source_version=sha256(raw.encode()).hexdigest(),
                scenes=[dict(id='one', title='兄弟', span=dict(start=0, end=2)),
                        dict(id='two', title='交谈', predecessor_id='one', span=dict(start=2, end=7))])
    async with database(tmp_path) as sessions, client_for(sessions) as api:
        (await api.put(base + query, json=body)).raise_for_status()
        preview = base + '/sync-preview' + query
        (await save_chapter(api, path, json={'raw_text': '姐妹在店中交谈'})).raise_for_status()
        before = (await api.get(base + query)).json()['data']
        response = await api.get(preview)
        assert response.status_code == 200, response.text
        impact = response.json()['data']
        assert impact['direct'] == ['one']
        assert impact['dependent'] == ['two']
        assert impact['positions'] == {'one': None, 'two': {'start': 2, 'end': 7}}
        assert impact['results'] == impact['waiting'] == []
        assert (await api.get(base + query)).json()['data'] == before
        (await save_chapter(api, path, json={'raw_text': raw})).raise_for_status()
        assert not (await api.get(base + query)).json()['data']['understanding_updated']
        assert not (await api.get(preview)).json()['data']['direct']


async def test_incremental_sync_requires_review_and_moves_references_atomically(tmp_path):
    path = CHAPTERS + '/ch1'
    base = f'{path}/storyboard-drafts/{uuid4()}'
    query = '?project_id=p1'
    body = dict(stage='configure', revision=0, source_version=sha256('兄弟在店中交谈'.encode()).hexdigest(),
                scenes=[dict(id='one', title='兄弟', span=dict(start=0, end=2)),
                        dict(id='two', title='交谈', span=dict(start=2, end=7), references=[dict(start=0, end=2)])])
    async with database(tmp_path) as sessions, client_for(sessions) as api:
        (await api.put(base + query, json=body)).raise_for_status()
        (await save_chapter(api, path, json={'raw_text': '三姐妹在店中交谈'})).raise_for_status()
        before = (await api.get(base + query)).json()['data']
        preview = (await api.get(base + '/sync-preview' + query)).json()['data']
        command = dict(request_id=str(uuid4()), version=preview['version'], choices={})
        sync = base + '/sync' + query
        assert (await api.post(sync, json=command)).status_code == 422
        assert (await api.get(base + query)).json()['data'] == before
        command['reviewed'] = {'0-2': dict(start=0, end=3)}
        result = await api.post(sync, json=command)
        assert result.status_code == 200, result.text
        saved = (await api.get(base + query)).json()['data']
        assert saved['raw_text'] == '三姐妹在店中交谈'
        assert saved['scenes'][1]['span'] == dict(start=3, end=8)
        assert saved['scenes'][1]['references'] == [dict(start=0, end=3)]
        assert not saved['understanding_updated']

        (await save_chapter(api, path, json={'raw_text': '交谈。交谈。'})).raise_for_status()
        saved = (await api.get(base + query)).json()['data']
        reset = dict(request_id=str(uuid4()), version=preview['version'], choices={}, redivide=True)
        assert (await api.post(sync, json=reset)).status_code == 409
        assert (await api.get(base + query)).json()['data'] == saved
        reset['version'] = (await api.get(base + '/sync-preview' + query)).json()['data']['version']
        response = await api.post(sync, json=reset)
        assert response.status_code == 200, response.text
        cleared = (await api.get(base + query)).json()['data']
        assert cleared['raw_text'] == '交谈。交谈。'
        assert cleared['stage'] == 'division'
        assert not cleared['scenes']


async def test_incremental_sync_tracks_new_formal_explanation_at_shifted_scene(tmp_path):
    chapter = CHAPTERS + '/ch1'
    base = f'{chapter}/storyboard-drafts/{uuid4()}'
    query = '?project_id=p1'
    body = dict(stage='configure', revision=0, source_version=sha256('兄弟在店中交谈'.encode()).hexdigest(),
                scenes=[dict(id='one', title='兄弟', span=dict(start=0, end=2)),
                        dict(id='two', title='交谈', span=dict(start=2, end=7))])
    async with database(tmp_path) as sessions, client_for(sessions) as api:
        (await api.put(base + query, json=body)).raise_for_status()
        text = '夜。兄弟在店中交谈'
        note = dict(id='shop', text='店里没有其他人', policy_version=2, excerpt='店中',
                    source_version=sha256(text.encode()).hexdigest())
        (await save_chapter(api, chapter, json=dict(raw_text=text, source_explanations=[note]))).raise_for_status()
        preview = (await api.get(base + '/sync-preview' + query)).json()['data']
        assert preview['direct'] == ['two']
        command = dict(request_id=str(uuid4()), version=preview['version'], choices={})
        (await api.post(base + '/sync' + query, json=command)).raise_for_status()
        reopened = (await api.get(base + query)).json()['data']
        assert reopened['current_explanations'][0]['start'] == 5
        assert reopened['scenes'][0]['span'] == dict(start=2, end=4)


async def test_incremental_sync_does_not_merge_two_old_occurrences_into_one(tmp_path):
    chapter = CHAPTERS + '/ch1'
    base = f'{chapter}/storyboard-drafts/{uuid4()}'
    query = '?project_id=p1'
    raw = '开门。开门。'
    body = dict(stage='configure', revision=0, source_version=sha256(raw.encode()).hexdigest(),
                scenes=[dict(id='one', title='先', span=dict(start=0, end=3)),
                        dict(id='two', title='后', span=dict(start=3, end=6))])
    async with database(tmp_path) as sessions, client_for(sessions) as api:
        (await save_chapter(api, chapter, json=dict(raw_text=raw))).raise_for_status()
        (await api.put(base + query, json=body)).raise_for_status()
        (await save_chapter(api, chapter, json=dict(raw_text='开门。关门。'))).raise_for_status()
        preview = (await api.get(base + '/sync-preview' + query)).json()['data']
        assert preview['positions'] == {'one': None, 'two': None}
        assert preview['unresolved'] == ['0-3', '3-6']
        command = dict(request_id=str(uuid4()), version=preview['version'], choices={},
                       reviewed={'0-3': dict(start=0, end=3), '3-6': dict(start=2, end=6)})
        assert (await api.post(base + '/sync' + query, json=command)).status_code == 422
        assert (await api.get(base + query)).json()['data']['raw_text'] == raw


async def test_formal_save_requires_basis_even_without_request_id(tmp_path):
    path = CHAPTERS + '/ch1'
    async with database(tmp_path) as sessions, client_for(sessions) as api:
        version = (await api.get(path)).json()['data']['basis_version']
        first = await api.patch(path, json=dict(raw_text='甲的新正文', expected_basis_version=version))
        first.raise_for_status()
        assert (await api.patch(path, json=dict(raw_text='乙的旧正文'))).status_code == 422
        assert (await api.get(path)).json()['data']['raw_text'] == '甲的新正文'


@pytest.mark.parametrize('revised, reviewed, second', [
    ('甲乙。起身。再挥手。', {'0-9': dict(start=0, end=10)}, '7-9'),
    ('甲乙。起身。\n\n挥手。', {}, '8-10'),
])
async def test_two_adaptations_move_independently_inside_reviewed_scene(tmp_path, revised, reviewed, second):
    path = CHAPTERS + '/ch1'
    raw = '甲乙。起身。挥手。'
    refs = [dict(start=i, end=i+2, excerpt=raw[i:i+2], targets=['a', 'b'], certainty='多候选',
                 evidence=[dict(start=0, end=2, excerpt='甲乙')]) for i in (3, 6)]
    people = [dict(id=key, name=raw[i], start=i, end=i+1, excerpt=raw[i], source='manual',
                   mentioned_only=False, references=refs if not i else []) for i, key in enumerate('ab')]
    async with database(tmp_path) as sessions, client_for(sessions) as api:
        (await save_chapter(api, path, json=dict(raw_text=raw, source_identities=people))).raise_for_status()
        url = f'{path}/storyboard-drafts/{uuid4()}'
        query = '?project_id=p1'
        body = dict(stage='configure', revision=0, source_version=sha256(raw.encode()).hexdigest(),
                    scenes=[dict(id='one', title='离开', span=dict(start=0, end=len(raw)))])
        (await api.put(url + query, json=body)).raise_for_status()
        for key in ('3-5', '6-8'):
            revision = (await api.get(url + query)).json()['data']['revision']
            choice = dict(revision=revision, scene_id='one', scope='decision', question_id=key, decision=dict(target='a'))
            (await api.put(url + '/context' + query, json=choice)).raise_for_status()
        (await save_chapter(api, path, json=dict(raw_text=revised, source_identities=[]))).raise_for_status()
        preview = (await api.get(url + '/sync-preview' + query)).json()['data']
        command = dict(request_id=str(uuid4()), version=preview['version'],
                       choices={'one': {'3-5': 'adapt', '6-8': 'adapt'}}, reviewed=reviewed)
        result = await api.post(url + '/sync' + query, json=command)
        assert result.status_code == 200, result.text
        draft = (await api.get(url + query)).json()['data']
        assert set(draft['contexts']['one']['decisions']) == {'3-5', second}


async def test_legacy_identity_without_lookup_summary_survives_unchanged_save(tmp_path):
    from tests.legacy_chapters import legacy_chapters

    path = CHAPTERS + '/legacy'
    async with database(tmp_path) as sessions:
        async with sessions.begin() as db:
            db.add_all(legacy_chapters('p1'))
        async with client_for(sessions) as api:
            original = (await api.get(path)).json()['data']
            response = await save_chapter(api, path, json={'title': '旧渡口'})
            assert response.status_code == 200, response.text
            assert (await api.get(path + '/history')).json()['data'] == []
            assert (await api.get(path)).json()['data'] == original


async def test_restore_legacy_facts_keeps_identity_and_marks_original_passage_for_review(tmp_path):
    from tests.legacy_chapters import legacy_chapters, legacy_fact_record

    path = CHAPTERS + '/legacy'
    async with database(tmp_path) as sessions:
        async with sessions.begin() as db:
            db.add_all(legacy_chapters('p1'))
            await db.flush()
            db.add(legacy_fact_record())
        async with client_for(sessions) as api:
            record, = (await api.get(path + '/history')).json()['data']
            assert not record['understanding'].get('relations')
            draft = await api.get(f"{path}/history/{record['id']}/draft", params={'project_id': 'p1'})
            assert draft.raise_for_status().json()['data'] == record
            result = await save_chapter(api, path, json={'restore_record_id': record['id']})
            assert result.status_code == 200, result.text
            restored = (await api.get(path)).json()['data']
            for item in (record, restored):
                assert item['manual_decisions'] == [dict(reason='保留旧名', identity='lin')]
                state = item['understanding']
                assert state['identities'][0]['id'] == 'lin'
                assert not state.get('events') and not state.get('relations')
                assert {(row['need'], row['excerpt']) for row in state['fact_waits']} == {
                    ('关系', '林渡递出铜表。'), ('行动', '林渡递出铜表。')}
            assert (await api.get(path + '/history')).json()['data'][-1] == record


@pytest.mark.parametrize('legacy', [True, False])
async def test_old_task_without_verifiable_input_cannot_supply_draft_facts(tmp_path, legacy):
    from app.models.task import Task

    path = CHAPTERS + '/ch1'
    draft_id = str(uuid4())
    async with database(tmp_path) as sessions:
        async with sessions.begin() as db:
            db.add(Task(id='old', kind='chapter_analysis', project_id='p1', tenant_id='default',
                        initiator_user_id='admin', is_legacy=legacy,
                        target_type='chapter_draft_analysis', status='succeeded',
                        result=dict(chapter_id='ch1', draft_id=draft_id, relations=[dict(code='所属')])))
        async with client_for(sessions) as api:
            before = (await api.get(path)).json()['data']
            result = await save_chapter(api, path, json=dict(draft_analysis=dict(task_id='old', draft_id=draft_id)))
            assert result.status_code == 409
            assert (await api.get(path)).json()['data'] == before
            assert (await api.get(path + '/history')).json()['data'] == []


async def test_restore_keeps_existing_plan_take_and_media_protection(tmp_path):
    from tests.directing.test_store import output, setup_story, workbench_sessions

    path = CHAPTERS + '/ch1'
    overview = '/api/v1/studio/projects/p1/directing/chapters/ch1/overview'
    async with database(tmp_path) as sessions, client_for(sessions) as api:
        scoped = await workbench_sessions(sessions)
        async with scoped.begin() as db:
            store, _, _, _, prompts = await setup_story(db)
            await output(db, prompts[0])
            await store.register_take(prompt_revision_id=prompts[0], task_id='task1', output_ordinal=0)
        original = (await api.get(overview)).raise_for_status().json()['data']
        assert original['sequences'][0]['take_count'] == 1
        (await save_chapter(api, path, json=dict(raw_text='兄弟走出店门。'))).raise_for_status()
        prior = (await api.get(path + '/history')).raise_for_status().json()['data'][-1]
        (await save_chapter(api, path, json=dict(restore_record_id=prior['id']))).raise_for_status()
        assert (await api.get(overview)).raise_for_status().json()['data']['sequences'] == original['sequences']
        for media in ('image1', 'video1'):
            assert (await api.delete('/api/v1/studio/files/' + media)).status_code == 409


async def test_joint_script_save_keeps_story_preview_binding(tmp_path):
    """确认凭据绑定故事变更，剧本与建议只在下游生效。"""
    async with database(tmp_path) as sessions, client_for(sessions) as api:
        path = CHAPTERS + '/joint'
        (await api.post(CHAPTERS, json=dict(id='joint', project_id='p1', index=2, title='夜行',
                                           raw_text='弟弟过桥'))).raise_for_status()
        edit = dict(raw_text='他夜里过桥')
        plan = (await api.post(path + '/source-preview', json=edit)).raise_for_status().json()['data']
        body = dict(source_choice=dict(token=plan['token'], settings=[]),
                    structured_script=dict(scenes=[dict(id='s', items=[dict(id='a', kind='action', text=edit['raw_text'])])]),
                    confirm_script_basis=True, script_guidance=[dict(scope='chapter', text='保留场号')])
        changed = await save_chapter(api, path, json=dict(body, raw_text='白天过桥'))
        assert changed.status_code == 409, changed.text
        saved = await save_chapter(api, path, json=dict(body, **edit))
        assert saved.status_code == 200, saved.text
        chapter = (await api.get(path)).json()['data']
        assert chapter['raw_text'] == edit['raw_text']
        assert chapter['structured_script']['scenes'][0]['items'][0]['text'] == edit['raw_text']
        assert chapter['script_guidance'][0]['text'] == '保留场号'

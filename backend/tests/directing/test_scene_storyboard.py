"""Faithful scene extraction through public task and common canvas APIs."""

from tests.chapter_save import save_chapter
from tests.canvas_urls import append_canvas_path, canvas_params, canvas_url
import asyncio
import json
from copy import deepcopy
from types import SimpleNamespace

from tests.directing.storyboard_prompt_fixture import video_prompt_response

import pytest

from app.models.llm import Model, Provider
from app.models.studio import Chapter
from app.task_worker import TaskWorker
from tests.directing.test_api import client_for
from tests.directing.test_store import database


@pytest.mark.asyncio
async def test_faithful_storyboard_builds_real_canvas_candidate_with_verified_source(tmp_path, monkeypatch):
    """The worker corrects invalid source evidence before a candidate can be saved."""
    original = '🌱小雨推门。小雨关灯。'
    result = {
        'missed_objects': [{'id': 'rain', 'kind': 'character', 'name': '小雨', 'excerpt': '小雨推门'}],
        'shots': [
            {'id': 'open', 'excerpt': '小雨推门。', 'object_ids': ['rain'], 'designs': [
                {'id': 'action', 'topic': 'performance', 'object_id': 'rain',
                 'fields': {'physical_action': {'state': 'fact', 'text': '推门', 'excerpt': '小雨推门'}}}]},
            {'id': 'close', 'excerpt': '小雨关灯。', 'object_ids': ['rain']},
        ],
    }
    calls = []

    class ControlledModel:
        """Only the external text response is controlled."""

        def __init__(self, **_kwargs):
            pass

        def invoke(self, messages, **_options):
            if response := video_prompt_response(messages):
                return response
            if 'storyboard_draft' in json.loads(messages[1].content):
                return SimpleNamespace(content='{"issues": []}')
            calls.append(str(messages))
            output = result
            if len(calls) == 1:
                output = {'shots': [{'id': 'bad', 'excerpt': '不存在的原文'}]}
            elif len(calls) == 4:
                output = {'shots': [{'id': 'ambiguous', 'excerpt': '小雨'}]}
            elif len(calls) == 5:
                output = {'shots': [{'id': 'outside', 'excerpt': '小雨关灯。',
                                     'visible_result': {'state': 'fact', 'text': '推门', 'excerpt': '推门'}}]}
            elif len(calls) == 6:
                output = {'shots': [{'id': 'door', 'excerpt': '小雨推门。'}, {'id': 'actor', 'excerpt': '小雨'},
                                    {'id': 'light', 'excerpt': '关灯。'}]}
            return SimpleNamespace(content=json.dumps(output, ensure_ascii=False))

    monkeypatch.setattr('app.task_worker.build_langchain_chat', ControlledModel)
    async with database(tmp_path) as sessions, client_for(sessions) as client:
        async with sessions.begin() as db:
            (await db.get(Chapter, 'ch1')).raw_text = original
            db.add(Provider(tenant_id="default", id='story-provider', provider_key='openai', name='openai', base_url='https://story.test/v1', api_key='test'))
            await db.flush()
            db.add(Model(id='story-text', name='text', category='text', provider_id='story-provider'))
        base = '/api/v1/studio/projects/p1/directing/chapters/ch1'
        chapter = (await client.get(base)).json()['data']
        scene = await client.post(base + '/sequences', json={'title': '场次', 'position': 0,
            'source_version': chapter['source_version'], 'span': {'start': 0, 'end': len(original)}})
        assert scene.status_code == 200, scene.text
        explanation = {'policy_version': 2, 'kind': 'explanation', 'id': 'rain', 'excerpt': '小雨推门',
                       'text': '小雨是人名', 'source_version': chapter['source_version']}
        saved = await save_chapter(client, '/api/v1/studio/chapters/ch1', json={'source_explanations': [
            explanation, {**explanation, 'id': 'normal', 'kind': 'normal', 'text': '无需解释'}]})
        assert saved.is_success
        prep = await client.put(base + '/shooting-explanations',
            json={'request_id': 'prep-save', 'expected_version': 0, 'source_version': chapter['source_version'],
                  'preparation': {'notes': [
                      {'id': 'carry', 'text': '切换细节时人物仍在场', 'scope': {'start': 6, 'end': 11}},
                      {'id': 'ignore', 'choice': 'skip', 'text': '不用这一条'}]}})
        assert prep.status_code == 200, prep.text
        path = base + '/sequences/' + scene.json()['data']['id'] + '/storyboards'
        request = {'request_id': 'first', 'name': '忠实稿', 'text_model_id': 'story-text', 'mode': 'faithful'}
        submitted = await client.post(path, json=request)
        assert submitted.status_code == 200, submitted.text
        task = submitted.json()['data']
        assert (await client.post(path, json=request)).json()['data']['task_id'] == task['task_id']
        assert task['status'] == 'queued'
        async def complete_task():
            worker = TaskWorker(sessions)
            try:
                await worker.tick()
                await asyncio.gather(*worker.jobs.values())
            finally:
                worker.text_pool.shutdown(wait=False)

        await complete_task()
        completed = await client.get(path + '/' + task['task_id'])
        assert completed.status_code == 200, completed.text
        ready = completed.json()['data']
        assert ready['status'] == 'succeeded', ready
        assert len(calls) == 2
        assert (await client.get((path + '/' + task['task_id']).replace('/p1/', '/p2/'))).status_code == 404
        candidate = ready['candidate']
        document = candidate['document']
        assert document['fixed_source']['shooting_notes'][0]['text'] == '切换细节时人物仍在场'
        cards = document['cards']
        assert len([card for card in cards if card['type'] == 'content.character']) == 1
        assert document['storyboard']['objects'][0]['origin'] == 'missed'
        refs = [card for card in cards if card['type'] == 'reference.character']
        assert len(refs) == 1 and refs[0]['image_binding'] is None
        shots = [card for card in cards if card['type'] == 'direction.shot']
        assert [card['visible_result']['text'] for card in shots] == ['小雨推门。', '小雨关灯。']
        assert all(card['estimated_duration']['state'] == 'undecided' for card in shots)
        assert {card['type'] for card in cards} == {
            'content.basis', 'content.text', 'content.character', 'reference.character', 'direction.shot'}
        assert all(not shot['model_card_ids'] for shot in document['storyboard']['shots'])
        assert document['storyboard']['origins'][shots[0]['id']]['sources'][0]['start'] == 1
        assert document['storyboard']['task_id'] == task['task_id']

        canvas_path = canvas_url('/api/v1/studio/generation-canvases/p1/') + task['canvas_id']
        before = (await client.get(canvas_path)).json()['data']
        assert before['revision'] == candidate['base_revision'] == 0
        assert [card['type'] for card in before['document']['cards']] == ['content.basis']
        edited_before_review = deepcopy(document)
        next(card for card in edited_before_review['cards'] if card['type'] == 'direction.shot')[
            'visible_result']['text'] = '离开车旁'
        unreviewed = await client.put(canvas_path, json={'request_id': 'unreviewed-candidate',
            'expected_revision': 0, 'document': edited_before_review})
        assert unreviewed.status_code == 409
        assert unreviewed.json()['data']['code'] == 'STORYBOARD_APPLICATION_REVIEW_REQUIRED'
        save = await client.put(canvas_path, json={'request_id': 'storyboard:' + task['task_id'],
            'expected_revision': candidate['base_revision'], 'document': document})
        assert save.status_code == 200, save.text
        opened = (await client.get(canvas_path)).json()['data']
        assert opened['document']['storyboard']['task_id'] == task['task_id']
        edited = opened['document']
        notes = {card['text']: card['id'] for card in edited['cards'] if card['type'] == 'content.text'}
        assert set(notes) == {'小雨是人名', '切换细节时人物仍在场'}
        for note, label, start, end in [('小雨是人名', '原文补充解释', 1, 5), ('切换细节时人物仍在场', '拍摄解释', 6, 11)]:
            assert edited['display_titles']['card:' + notes[note]] == label
            origin = edited['storyboard']['origins'][notes[note]]
            assert origin['applicability']['shot_ids'] == [shots[0 if start == 1 else 1]['shot_id']]
            [source] = origin['sources']
            assert (source['start'], source['end'], source['excerpt']) == (start, end, original[start:end])
        first_shot = next(card for card in edited['cards'] if card['type'] == 'direction.shot')
        first_shot['visible_result'].update(text='缓慢推门', authorship='user', purpose='constraint')
        save = await client.put(canvas_path, json={'request_id': 'manual', 'expected_revision': opened['revision'], 'document': edited})
        assert save.status_code == 200, save.text
        persisted = (await client.get(canvas_path)).json()['data']['document']
        field = next(card for card in persisted['cards'] if card['id'] == first_shot['id'])['visible_result']
        assert field['authorship'] == 'user' and field['state'] == 'fact' and field['purpose'] == 'constraint'
        assert field['source_locator'] == '小雨推门。'
        assert persisted['storyboard']['origins'][first_shot['id']]['manually_edited']

        late = (await client.post(path, json={**request, 'request_id': 'late'})).json()['data']
        late_path = canvas_url('/api/v1/studio/generation-canvases/p1/') + late['canvas_id']
        prior = (await client.get(late_path)).json()['data']
        save = await client.put(late_path, json={'request_id': 'user-first', 'expected_revision': prior['revision'],
            'document': {**prior['document'], 'name': '人工先保存'}})
        assert save.status_code == 200, save.text
        await complete_task()
        pending = (await client.get(path + '/' + late['task_id'])).json()['data']
        assert pending['status'] == 'succeeded' and pending['pending_application']
        assert pending['candidate']['base_revision'] == 0
        conflict = await client.put(late_path, json={'request_id': 'storyboard:' + late['task_id'],
            'expected_revision': pending['candidate']['base_revision'], 'document': pending['candidate']['document']})
        assert conflict.status_code == 409
        untouched = (await client.get(late_path)).json()['data']
        assert untouched['document']['name'] == '人工先保存' and 'storyboard' not in untouched['document']
        late_task_path = path + '/' + late['task_id']
        diff = await client.post(late_task_path + '/diff', json={'expected_revision': untouched['revision']})
        assert diff.status_code == 200, diff.text
        assert {item['type'] for item in diff.json()['data']['added']} >= {'direction.shot', 'content.text'}
        applied = await client.post(late_task_path + '/apply', json={'expected_revision': untouched['revision']})
        assert applied.status_code == 200, applied.text
        saved = applied.json()['data']
        assert saved['document']['name'] == '人工先保存'
        fixed_id = saved['document']['fixed_source']['card_id']
        assert any(fixed_id in group['card_ids'] for group in saved['document']['groups'])
        assert saved == (await client.get(late_path)).json()['data']
        replay = await client.post(late_task_path + '/apply', json={'expected_revision': untouched['revision']})
        assert replay.json()['data'] == saved
        rejected = (await client.post(path, json={**request, 'request_id': 'unrepairable', 'pending_modality': 'video'})).json()['data']
        await complete_task()
        failed = (await client.get(path + '/' + rejected['task_id'])).json()['data']
        assert failed['status'] == 'failed' and failed['candidate'] is None
        assert len(calls) == 5, 'one initial request and at most one correction per task'
        rejected_path = canvas_url('/api/v1/studio/generation-canvases/p1/') + rejected['canvas_id']
        after_failure = (await client.get(rejected_path)).json()['data']
        assert after_failure['revision'] == 0 and len(after_failure['document']['cards']) == 1
        listed = await client.get(path, params={**canvas_params(path), **({'canvas_id': rejected['canvas_id']})})
        assert listed.status_code == 200, listed.text
        assert [task['task_id'] for task in listed.json()['data']] == [failed['task_id']]
        assert not listed.json()['data'][0]['candidate_available']
        assert (await client.get(path.replace('/p1/', '/p2/'))).status_code == 404
        retry_path = append_canvas_path(path, f"/{failed['task_id']}/retry")
        retry_request = {'request_id': 'retry-same-target'}
        retried = await client.post(retry_path, json=retry_request)
        assert retried.status_code == 200, retried.text
        retry = retried.json()['data']
        assert retry['canvas_id'] == rejected['canvas_id'] and retry['task_id'] != failed['task_id']
        assert (await client.post(retry_path, json=retry_request)).json()['data']['task_id'] == retry['task_id']
        assert (await client.post(retry_path, json={'request_id': 'parallel-retry'})).status_code == 409
        assert (await client.post(retry_path.replace('/p1/', '/p2/'), json=retry_request)).status_code == 404
        await complete_task()
        recovered = (await client.get(path + '/' + retry['task_id'])).json()['data']
        assert recovered['status'] == 'succeeded' and recovered['pending_application']
        assert recovered['candidate_available'] and recovered['candidate']['base_revision'] == 0
        pending_models = [card for card in recovered['candidate']['document']['cards'] if card['type'].startswith('model.')]
        assert len(calls) == 6
        recovered_index = recovered['candidate']['document']['storyboard']
        actor = recovered_index['shots'][1]['card_id']
        assert recovered_index['origins'][actor]['sources'][0]['start'] == 6
        assert not pending_models
        assert (await client.get(rejected_path)).json()['data'] == after_failure
        tasks = (await client.get('/api/v1/film/tasks', params={**canvas_params('/api/v1/film/tasks'), **({'project_id': 'p1'})})).json()['data']['items']
        assert {item['task_kind'] for item in tasks} == {'directing_storyboard'}
        assert len(tasks) == 4


@pytest.mark.asyncio
@pytest.mark.parametrize(('topic', 'field', 'subject', 'reason'), [
    ('blocking', 'position', 'warehouse', '场所'),
    ('camera', 'viewpoint', 'rain', '不接受'),
    ('blocking', 'position', 'unknown', '未登记'),
])
async def test_storyboard_repairs_the_invalid_design_subject(tmp_path, monkeypatch, topic, field, subject, reason):
    """A repair can identify the bad subject without dropping the design or the location."""
    original = '小雨走进仓库。'
    proposal = '用仓库门框交代小雨的位置'
    calls = []

    class ControlledModel:
        def __init__(self, **_kwargs):
            pass

        def invoke(self, messages, **_options):
            if response := video_prompt_response(messages):
                return response
            if 'storyboard_draft' in json.loads(messages[1].content):
                return SimpleNamespace(content='{"issues": []}')
            calls.append(messages[-1].content)
            design = {'id': 'door', 'topic': topic, 'object_id': subject,
                      'fields': {field: {'state': 'proposal', 'text': proposal}}}
            lighting = {'id': 'light', 'topic': 'lighting', 'object_id': 'rain',
                        'fields': {'light_direction': {'state': 'proposal', 'text': '用侧光表现门框'}}}
            feedback = json.loads(calls[-1].split('\n', 1)[1]) if len(calls) == 2 else []
            issues = {tuple(issue['loc']): issue['msg'] for issue in feedback}
            if reason in issues.get(('shots', 0, 'designs', 0, 'object_id'), ''):
                if topic == 'camera':
                    design.pop('object_id')
                else:
                    design['object_id'] = 'rain'
            if '不接受' in issues.get(('shots', 0, 'designs', 1, 'object_id'), ''):
                lighting.pop('object_id')
            return SimpleNamespace(content=json.dumps({
                'missed_objects': [
                    {'id': 'rain', 'kind': 'character', 'name': '小雨', 'excerpt': '小雨'},
                    {'id': 'warehouse', 'kind': 'scene', 'name': '仓库', 'excerpt': '仓库'},
                ],
                'shots': [{'id': 'enter', 'excerpt': original, 'object_ids': ['rain', 'warehouse'],
                           'designs': [design, lighting]}],
            }, ensure_ascii=False))

    monkeypatch.setattr('app.task_worker.build_langchain_chat', ControlledModel)
    async with database(tmp_path) as sessions, client_for(sessions) as client:
        async with sessions.begin() as db:
            (await db.get(Chapter, 'ch1')).raw_text = original
            db.add(Provider(tenant_id="default", id='story-subject-provider', provider_key='openai', name='openai', base_url='https://story.test/v1', api_key='test'))
            await db.flush()
            db.add(Model(id='subject-image', name='gpt-image-1', category='image', provider_id='story-subject-provider'))
            db.add(Model(id='story-subject-text', name='text', category='text', provider_id='story-subject-provider'))
        base = '/api/v1/studio/projects/p1/directing/chapters/ch1'
        chapter = (await client.get(base)).json()['data']
        scene = await client.post(base + '/sequences', json={'title': '场次', 'position': 0,
            'source_version': chapter['source_version'], 'span': {'start': 0, 'end': len(original)}})
        assert scene.status_code == 200, scene.text
        path = base + '/sequences/' + scene.json()['data']['id'] + '/storyboards'
        submitted = await client.post(path, json={'request_id': 'subject', 'text_model_id': 'story-subject-text', 'production_model_id': 'subject-image'})
        assert submitted.status_code == 200, submitted.text
        worker = TaskWorker(sessions)
        try:
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
        finally:
            worker.text_pool.shutdown(wait=False)
        ready = (await client.get(path + '/' + submitted.json()['data']['task_id'])).json()['data']
        assert ready['status'] == 'succeeded', ready
        assert len(calls) == 2
        document = ready['candidate']['document']
        assert any(card['type'] == 'reference.place' for card in document['cards'])
        card = next(card for card in document['cards'] if card['type'] == 'model.image')
        text = ''.join(part['text'] for part in card['prompt']['segments'])
        assert '用侧光表现门框' in text and proposal in text
        if topic == 'blocking':
            assert '小雨' in text


@pytest.mark.asyncio
async def test_default_complete_storyboard_keeps_proposals_distinct_from_source_facts(tmp_path, monkeypatch):
    """Both modes run the same task and save path; only complete permits proposals."""
    original = '阿青扶起椅子。'
    fact = {'state': 'fact', 'text': '扶起椅子', 'excerpt': original}
    proposal = {'state': 'proposal', 'text': '以低机位表现起身动作', 'excerpt': original, 'reason': '突出动作变化'}
    shot = {'id': 'action', 'excerpt': original, 'narrative_role': fact}
    complete = {'shots': [{**shot, 'visible_result': proposal, 'designs': [
        {'id': 'camera', 'topic': 'camera', 'fields': {'viewpoint': proposal}},
        {'id': 'light', 'topic': 'lighting', 'fields': {'light_direction': {
            'state': 'undecided', 'reason': '待确认场地光线'}}},
    ]}]}
    calls = []

    class ControlledModel:
        """Control only external output and transport failure."""

        def __init__(self, **_kwargs):
            pass

        def invoke(self, messages, **_options):
            if response := video_prompt_response(messages):
                return response
            if 'storyboard_draft' in json.loads(messages[1].content):
                return SimpleNamespace(content='{"issues": []}')
            import httpx
            args = json.loads(messages[1].content)
            calls.append(args['mode'])
            if len(calls) == 5:
                raise httpx.ConnectError('fixture provider unavailable')
            if len(calls) == 1:
                result = {'shots': [{**shot, 'visible_result': {**proposal, 'state': 'fact'}}]}
            else:
                result = {'shots': [shot]} if len(calls) == 4 else complete
            return SimpleNamespace(content=json.dumps(result, ensure_ascii=False))

    monkeypatch.setattr('app.task_worker.build_langchain_chat', ControlledModel)
    async with database(tmp_path) as sessions, client_for(sessions) as client:
        async with sessions.begin() as db:
            (await db.get(Chapter, 'ch1')).raw_text = original
            db.add(Provider(tenant_id="default", id='story-modes-provider', provider_key='openai', name='openai', base_url='https://story.test/v1', api_key='test'))
            await db.flush()
            db.add(Model(id='story-modes-text', name='text', category='text', provider_id='story-modes-provider'))
        base = '/api/v1/studio/projects/p1/directing/chapters/ch1'
        chapter = (await client.get(base)).json()['data']
        scene = await client.post(base + '/sequences', json={'title': '场次', 'position': 0,
            'source_version': chapter['source_version'], 'span': {'start': 0, 'end': len(original)}})
        assert scene.status_code == 200, scene.text
        path = base + '/sequences/' + scene.json()['data']['id'] + '/storyboards'
        note = {'id': 'space', 'text': '动作之间维持人物位置', 'scope': {'start': 0, 'end': 2}}
        stored = await client.put(base + '/shooting-explanations', json={'request_id': 'local-explanation',
            'expected_version': 0, 'source_version': chapter['source_version'], 'preparation': {'notes': [note]}})
        assert stored.status_code == 200, stored.text
        worker = TaskWorker(sessions)
        try:
            async def extract(request_id, **config):
                response = await client.post(path, json={'request_id': request_id,
                    'text_model_id': 'story-modes-text', **config})
                assert response.status_code == 200, response.text
                task_id = response.json()['data']['task_id']
                await worker.tick()
                await asyncio.gather(*worker.jobs.values())
                return (await client.get(path + '/' + task_id)).json()['data']

            expanded = await extract('default-mode')
            assert expanded['status'] == 'succeeded', expanded
            candidate = expanded['candidate']
            assert candidate['document']['storyboard']['mode'] == 'complete'
            assert candidate['document']['fixed_source']['shooting_notes'][0]['text'] == note['text']
            canvas_path = canvas_url('/api/v1/studio/generation-canvases/p1/') + expanded['canvas_id']
            applied = await client.put(canvas_path, json={'request_id': 'storyboard:' + expanded['task_id'],
                'expected_revision': candidate['base_revision'], 'document': candidate['document']})
            assert applied.status_code == 200, applied.text
            saved = (await client.get(canvas_path)).json()['data']
            cards = saved['document']['cards']
            frame = next(card for card in cards if card['type'] == 'direction.shot')
            assert frame['narrative_role']['state'] == 'fact'
            assert frame['visible_result']['state'] == 'proposal'
            assert frame['visible_result']['text'] == proposal['text']
            assert frame['visible_result']['extraction_reason'] == proposal['reason']
            assert not any(card['type'].startswith('model.') for card in cards)

            faithful = await extract('explicit-faithful', mode='faithful')
            assert faithful['status'] == 'succeeded', faithful
            assert faithful['candidate']['document']['storyboard']['mode'] == 'faithful'
            assert faithful['candidate']['document']['fixed_source']['shooting_notes'][0]['text'] == note['text']
            assert not any(card['type'] == 'direction.camera' for card in faithful['candidate']['document']['cards'])
            assert calls == ['complete', 'complete', 'faithful', 'faithful']

            failed = await extract('provider-failed')
            assert failed['status'] == 'failed' and failed['candidate'] is None and failed['error']
            assert calls == ['complete', 'complete', 'faithful', 'faithful', 'complete']
            assert (await client.get(canvas_path)).json()['data'] == saved
        finally:
            worker.text_pool.shutdown(wait=False)


@pytest.mark.asyncio
async def test_reextract_requires_confirmed_revised_scene_and_undo_restores_source(tmp_path, monkeypatch):
    """Adoption uses the explicitly re-confirmed range and retains old cited evidence."""
    old, new = '小雨握住门把，刷门卡推门。', '前缀。小雨关门。'

    class ControlledModel:
        def __init__(self, **_kwargs):
            pass

        def invoke(self, messages, **_options):
            if response := video_prompt_response(messages):
                return response
            if 'storyboard_draft' in json.loads(messages[1].content):
                return SimpleNamespace(content='{"issues": []}')
            excerpt = '小雨关门。' if '小雨关门。' in str(messages) else old
            verb = '关门' if excerpt != old else '推门'
            output = {'shots': [{'id': 'door', 'excerpt': excerpt, 'designs': [{
                'id': 'light', 'topic': 'lighting',
                'fields': {'light_direction': {'state': 'fact', 'text': verb, 'excerpt': excerpt}}}]}]}
            if excerpt == old:
                output['missed_objects'] = [{'id': 'handle', 'name': '门把', 'kind': 'prop', 'excerpt': old},
                                            {'id': 'key', 'name': '门卡', 'kind': 'prop', 'excerpt': old}]
            return SimpleNamespace(content=json.dumps(output, ensure_ascii=False))

    monkeypatch.setattr('app.task_worker.build_langchain_chat', ControlledModel)
    async with database(tmp_path) as sessions, client_for(sessions) as client:
        async with sessions.begin() as db:
            (await db.get(Chapter, 'ch1')).raw_text = old
            db.add(Provider(tenant_id="default", id='story-provider', provider_key='openai', name='openai', base_url='https://story.test/v1', api_key='test'))
            await db.flush()
            db.add(Model(id='story-text', name='text', category='text', provider_id='story-provider'))

        async def data(response):
            assert response.status_code == 200, response.text
            return response.json()['data']

        async def run(path, task):
            worker = TaskWorker(sessions)
            try:
                await worker.tick()
                await asyncio.gather(*worker.jobs.values())
            finally:
                worker.text_pool.shutdown(wait=False)
            result = await data(await client.get(path + '/' + task['task_id']))
            assert result['status'] == 'succeeded', result
            return result

        base = '/api/v1/studio/projects/p1/directing/chapters/ch1'
        chapter = await data(await client.get(base))
        scene = await data(await client.post(base + '/sequences', json={'title': '场次', 'position': 0,
            'source_version': chapter['source_version'], 'span': {'start': 0, 'end': len(old)}}))
        scene_path = base + '/sequences/' + scene['id']
        path = scene_path + '/storyboards'
        command = {'request_id': 'first', 'text_model_id': 'story-text', 'mode': 'faithful'}
        first = await run(path, await data(await client.post(path, json=command)))
        canvas_id = first['canvas_id']
        canvas_path = canvas_url('/api/v1/studio/generation-canvases/p1/') + canvas_id
        await data(await client.put(canvas_path, json={'request_id': 'storyboard:' + first['task_id'],
            'expected_revision': 0, 'document': first['candidate']['document']}))
        current = await data(await client.get(canvas_path))
        old_document = current['document']
        fixed_id = old_document['fixed_source']['card_id']
        design = next(card for card in old_document['cards'] if card['type'] == 'direction.shot')
        design['visible_result'].update(text='手工布光', authorship='user')
        assert {card['name'] for card in old_document['cards'] if card['type'] == 'content.prop'} == {'门把', '门卡'}
        prop = next(card for card in old_document['cards'] if card['type'] == 'content.prop')
        prop_source = {'canvas_id': canvas_id, 'card_id': prop['id'], 'port_id': 'text', 'position': 0}
        old_document['cards'] += [{'id': 'manual-note', 'type': 'content.text', 'text': '人工新增'},
            {'id': 'manual-model', 'type': 'model.text', 'model_id': 'story-text',
             'input_bindings': [{'id': 'prop-use', 'input_port': 'text', 'source': prop_source}],
             'prompt': {'segments': [{'id': 'prefix', 'kind': 'text', 'text': '检查'},
                 {'id': 'quoted-prop', 'kind': 'reference', 'binding_id': 'prop-use'},
                 {'id': 'suffix', 'kind': 'text', 'text': '的状态'}]}}]
        old_document['edges'].append({'id': 'manual-link', 'source_card': prop['id'], 'source_port': 'text',
                                       'target_card': 'manual-model', 'target_port': 'text'})
        old_document['input_order']['manual-model'] = {'text': ['manual-link']}
        await data(await client.put(canvas_path, json={'request_id': 'manual-source-user',
            'expected_revision': current['revision'], 'document': old_document}))
        before = await data(await client.get(canvas_path))
        compiled_before = await data(await client.post(canvas_path + '/precheck', json={'card_id': 'manual-model'}))
        assert old in compiled_before['input']['text']

        await data(await save_chapter(client, '/api/v1/studio/chapters/ch1', json={'raw_text': new}))
        submit_path = scene_path + canvas_url('/canvases/') + canvas_id + '/storyboards'
        reextract = {**command, 'request_id': 'reextract', 'adopt_current_source': True}
        unconfirmed = await client.post(submit_path, json=reextract)
        assert unconfirmed.status_code == 409, unconfirmed.text
        revised = await data(await client.get(base))
        await data(await client.put(scene_path, json={'title': scene['title'], 'position': scene['position'],
            'source_version': revised['source_version'], 'expected_version': scene['version'],
            'span': {'start': len('前缀。'), 'end': len(new)}}))
        result = await run(path, await data(await client.post(submit_path, json=reextract)))
        assert result['canvas_id'] == canvas_id and result['pending_application']
        candidate = result['candidate']['document']
        assert next(card for card in candidate['cards'] if card['id'] == candidate['fixed_source']['card_id'])['text'] == '小雨关门。'
        ordinary = await client.put(canvas_path, json={'request_id': 'forged-source',
            'expected_revision': before['revision'], 'document': candidate})
        assert ordinary.status_code == 422 and ordinary.json()['data']['code'] == 'FIXED_SOURCE_IMMUTABLE'
        app_path = path + '/' + result['task_id']
        diff = await data(await client.post(app_path + '/diff', json={'expected_revision': before['revision']}))
        assert diff['source_changed'] and any(item['id'] == design['id'] and item['manually_edited'] for item in diff['modified'])
        assert [(item['id'], item['lost_targets']) for item in diff['orphaned']] == [('manual-model', ['门把'])]
        conflict = await client.post(app_path + '/apply', json={'expected_revision': before['revision'] - 1})
        assert conflict.status_code == 409
        assert (await data(await client.get(canvas_path)))['revision'] == before['revision']

        applied = await data(await client.post(app_path + '/apply', json={'expected_revision': before['revision']}))
        document = applied['document']
        assert not applied['source_changed'] and document['fixed_source']['card_id'] != fixed_id
        assert next(card for card in document['cards'] if card['id'] == fixed_id)['text'] == old
        assert document['storyboard']['origins'][design['id']]['sources'][0]['card_id'] == fixed_id
        assert next(card for card in document['cards'] if card['id'] == design['id'])['visible_result']['text'] == '手工布光'
        assert any(card['id'] == 'manual-note' for card in document['cards'])
        compiled_after = await data(await client.post(canvas_path + '/precheck', json={'card_id': 'manual-model'}))
        assert compiled_after['input']['text'] == '检查门把的状态'
        undo = {'request_id': 'undo-source', 'expected_revision': applied['revision'],
                'direction': 'undo', 'document': before['document']}
        restored = await data(await client.post(app_path + '/restore', json=undo))
        assert restored['source_changed'] and restored['document'] == before['document']
        assert restored == await data(await client.get(canvas_path))
        compiled_restored = await data(await client.post(canvas_path + '/precheck', json={'card_id': 'manual-model'}))
        assert compiled_restored['input']['text'] == compiled_before['input']['text']

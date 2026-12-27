"""复杂分镜的正式任务、保存和编译使用同一共同画布。"""

from tests.canvas_urls import append_canvas_path, canvas_url
import asyncio
import json
from types import SimpleNamespace

from tests.directing.storyboard_prompt_fixture import video_prompt_response

import pytest

from app.models.llm import Model, Provider
from app.models.studio import Chapter, Character, CharacterImage, FileUsage, ProjectPropLink, Prop, PropImage
from app.task_worker import TaskWorker
from tests.directing.storyboard_scope_fixture import START, END, SCRIPT, complex_design
from tests.directing.test_api import client_for
from tests.directing.test_store import database
from tests.test_generation_canvas_images import image_storage, result_png  # noqa: F401


async def read_data(client, method, path, body=None):
    response = await client.request(method, path, json=body)
    assert response.is_success, response.text
    return response.json()['data']


async def choose_fixed_portrait(client, path):
    """新分镜只带人物身份，用户在已保存的画布上明确选图并采用到对应制作片段。"""
    saved = await read_data(client, 'GET', path)
    doc = saved['document']
    cards = {card['id']: card for card in doc['cards']}
    ref = next(card for card in cards.values() if card['type'] == 'reference.character')
    assert not ref.get('scene_object_source') and not ref.get('image_binding')
    doc['cards'].append({'id': 'portrait', 'type': 'content.image', 'file_id': 'image1'})

    def connect(source, target, port, key):
        doc['edges'].append({'id': key, 'source_card': source, 'source_port': 'image',
                             'target_card': target, 'target_port': port})
        doc['input_order'].setdefault(target, {}).setdefault(port, []).append(key)
        return {'canvas_id': doc['id'], 'card_id': source, 'port_id': 'image', 'position': 0}

    ref['image_binding'] = {'file_id': 'image1', 'source': connect('portrait', ref['id'], 'image_source', 'select')}
    for shot in doc['storyboard']['shots']:
        for use in shot['reference_uses']:
            if use['object_id'] != ref['name_binding']['object_id']:
                continue
            assert not use['active']
            model = cards[use['model_card_id']]
            port = 'image' if model['type'] == 'model.image' else 'subject_image'
            key = use['binding_id']
            model['input_bindings'].append({'id': key, 'input_port': port, 'prompt_owned': False,
                'subject_name': ref['name'] if port == 'subject_image' else None,
                'source': connect(ref['id'], model['id'], port, key)})
            use['active'] = True
    await read_data(client, 'PUT', path, {'request_id': 'pick-portrait', 'expected_revision': saved['revision'], 'document': doc})


def verify_productions(document, modality):
    cards = {card['id']: card for card in document['cards']}
    storyboard = document['storyboard']
    assert all(card['type'] == 'direction.shot' for card in cards.values() if card['type'].startswith('direction.'))
    for shot in storyboard['shots']:
        assert cards[shot['card_id']]['productions'] == [
            {'model_card_id': key, 'role': 'segment' if modality == 'video' else 'image'} for key in shot['model_card_ids']]
        for key in shot['model_card_ids']:
            model = cards[key]
            assert model['type'] == f'model.{modality}' and model['prompt']['segments']
            assert not model.get('frame_targets')
            assert not any(binding['input_port'] == 'text' for binding in model['input_bindings'])
            assert {row['card_id'] for row in model['prompt_basis']} >= {shot['card_id'], document['fixed_source']['card_id']}
            for evidence in storyboard['origins'][key]['sources']:
                assert SCRIPT[evidence['start']:evidence['end']] == evidence['excerpt']
                assert evidence['source_version'] == storyboard['source_version']


@pytest.mark.asyncio
@pytest.mark.parametrize('overwrite', [False, True])
async def test_complex_scope_reaches_real_compiler_without_expanding_dependencies(tmp_path, monkeypatch, image_storage, overwrite):
    calls = []
    outputs = []
    writers = {}

    class ControlledModel:
        """替换供应商输出，保留任务、验证、保存及真实编译。"""

        def __init__(self, **_kwargs):
            pass

        def invoke(self, messages, **_options):
            if response := video_prompt_response(messages):
                inputs = json.loads(messages[1].content)
                writers[inputs['prompt_unit']['card_id']] = inputs
                return response
            if 'storyboard_draft' in json.loads(messages[1].content):
                return SimpleNamespace(content='{"issues": []}')
            args = json.loads(messages[1].content)
            if 'organization_inputs' in args:
                calls.append('organization')
                assert [item['id'] for item in args['organization_inputs']] == ['rear']
                segments = [{'id': 'take-out', 'excerpt': START, 'seconds': 9, 'ratio': '16:9'},
                            {'id': 'lift', 'excerpt': END, 'seconds': 9, 'ratio': '16:9'}]
                if len(messages) == 2:
                    segments[0]['ratio'] = '4:5'
                output = {'shots': [{'id': 'rear', 'segments': segments}]}
            elif 'mode' in args:
                calls.append('storyboard')
                output = complex_design(args['objects'][0]['id'])
                if len(calls) == 2:
                    output['designs'][1]['fields']['position']['dependencies'][0]['field_id'] = 'orientation'
                else:
                    outputs.append(output)
            else:
                calls.append('objects')
                output = {'objects': [{'kind': 'character', 'name': '林舟', 'description': '码头勘查者',
                                       'excerpt': '林舟在码头', 'asset_id': 'scope-character'}]}
            # 复杂设计及其纠错的 UTF-8 字节合计超出无用量时的保守上限。此组模拟有用量回执的模型。
            return SimpleNamespace(content=json.dumps(output, ensure_ascii=False),
                                   usage_metadata={'output_tokens': 12000 if 'mode' in args else 300})

    image_storage['files/space.png'] = (result_png(b'space'), 'image/png', {})
    monkeypatch.setattr('app.task_worker.build_langchain_chat', ControlledModel)
    async with database(tmp_path) as sessions, client_for(sessions) as client:
        async with sessions.begin() as db:
            (await db.get(Chapter, 'ch1')).raw_text = SCRIPT
            db.add_all([Provider(tenant_id="default", id='scope-openai', provider_key='openai', name='openai', base_url='https://fixture.test/v1', api_key='test'),
                        Provider(tenant_id="default", id='scope-vidu', provider_key='vidu', name='vidu', base_url='https://fixture.test/v1', api_key='test'),
                        Character(id='scope-character', project_id='p1', name='林舟', style='真人都市')])
            await db.flush()
            db.add_all([Model(id='scope-text', name='fixture-text', category='text', provider_id='scope-openai'),
                        Model(id='scope-image', name='gpt-image-1', category='image', provider_id='scope-openai'),
                        Model(id='scope-video', name='viduq2', category='video', provider_id='scope-vidu'),
                        FileUsage(file_id='image1', project_id='p1', usage_kind='generation_upload'),
                        CharacterImage(character_id='scope-character', file_id='image1', is_primary=True)])
        chapter_path = '/api/v1/studio/projects/p1/directing/chapters/ch1'
        chapter = await read_data(client, 'GET', chapter_path)
        scene = await read_data(client, 'POST', chapter_path + '/sequences', {'title': '码头', 'position': 0,
            'source_version': chapter['source_version'], 'span': {'start': 0, 'end': len(SCRIPT)}})
        endpoint = chapter_path + '/sequences/' + scene['id']
        worker = TaskWorker(sessions)
        try:
            async def work():
                await worker.tick()
                await asyncio.gather(*worker.jobs.values())

            await read_data(client, 'POST', endpoint + '/objects/extractions/tasks', {'request_id': 'objects', 'model_id': 'scope-text'})
            await work()
            prepared = await read_data(client, 'GET', endpoint + '/objects')
            await read_data(client, 'PUT', endpoint + '/objects/' + prepared['objects'][0]['id'],
                            {'expected_revision': prepared['revision'], 'asset_id': 'scope-character'})

            async def build(model):
                task = await read_data(client, 'POST', endpoint + '/storyboards',
                    {'request_id': model, 'text_model_id': 'scope-text', 'production_model_id': model})
                await work()
                finished = await read_data(client, 'GET', endpoint + '/storyboards/' + task['task_id'])
                assert finished['status'] == 'succeeded', finished
                candidate = finished['candidate']
                path = canvas_url('/api/v1/studio/generation-canvases/p1/') + task['canvas_id']
                await read_data(client, 'PUT', path, {'request_id': 'storyboard:' + task['task_id'],
                    'expected_revision': candidate['base_revision'], 'document': candidate['document']})
                await choose_fixed_portrait(client, path)
                return path, await read_data(client, 'GET', path)

            image_path, image = await build('scope-image')
            assert calls == ['objects', 'storyboard', 'storyboard']
            verify_productions(image['document'], 'image')
            image_story = image['document']['storyboard']
            first_model = image_story['shots'][0]['model_card_ids'][0]
            compiled = await read_data(client, 'GET', append_canvas_path(image_path, f'/cards/{first_model}/compile'))
            assert all(text in compiled['text'] for text in ('合用前段锚点', '开启画面定位', '前镜调度选择'))
            assert all(text not in compiled['text'] for text in ('排除后镜锚点', '排除候选锚点', '排除另一镜头画面', '仅声音阶段风声'))
            assert '开启画面' in compiled['text']
            checked = await read_data(client, 'POST', image_path + '/precheck', {'card_id': first_model})
            assert checked['can_run'], checked['diagnostics']
            assert [item['file_id'] for item in checked['input']['media']] == ['image1']

            video_path, video = await build('scope-video')
            assert calls == ['objects', 'storyboard', 'storyboard', 'storyboard', 'organization', 'organization']
            verify_productions(video['document'], 'video')
            data = video['document']
            first, second = data['storyboard']['shots']
            models = {card['id']: card for card in data['cards'] if card['type'] == 'model.video'}
            assert [models[key]['config']['seconds'] for key in first['model_card_ids']] == [5]
            assert [models[key]['config']['seconds'] for key in second['model_card_ids']] == [9, 9]
            assert [len(segment['object_ids']) for segment in second['segments']] == [1, 2]
            assert [(use['model_card_id'], use['active']) for use in second['reference_uses']] == [
                (second['model_card_ids'][0], True), (second['model_card_ids'][1], True), (second['model_card_ids'][1], False)]
            assert len([card for card in data['cards'] if card['type'] == 'direction.shot']) == 2
            assert len({item for shot in (first, second) for item in shot['object_ids']}) == 2
            for model_id, include, exclude in zip(second['model_card_ids'],
                    ['分段动作取出', '分段动作举高'], ['分段动作举高', '分段动作取出']):
                writer = writers[model_id]
                unit = writer['prompt_unit']
                assert unit['shot']['object_ids'] == unit['segment']['object_ids']
                assert 'reference_uses' not in unit['shot'] and 'reference_overrides' not in unit['shot']
                # 写稿时旧角色主图未获授权。画布上明确选用后才参与实际提交。
                assert writer['references'] == []
                checked = await read_data(client, 'POST', video_path + '/precheck', {'card_id': model_id})
                assert checked['can_run'], checked['diagnostics']
                assert include in checked['input']['text'] and exclude not in checked['input']['text']
                assert '仅声音阶段风声' not in checked['input']['text'] and '未满足条件不降灯' not in checked['input']['text']
                assert checked['input']['media'][0]['file_id'] == 'image1'
            assert not (await read_data(client, 'GET', video_path + '/runtime'))['runs']

            card = next(item for item in data['cards'] if item['id'] == second['model_card_ids'][1])
            card['prompt'] = {'segments': [{'id': 'manual', 'kind': 'text', 'text': '人工调整的分段动作'}]}
            card['generated_prompt']['edit_confirmed'] = True
            ungrouped = first['model_card_ids'][0]
            owners = {item['id']: item for item in data['cards'] if item['type'] == 'direction.shot'}
            # 第一张明确解绑，另一个镜头的片段转到第一个镜头作备选。
            owners[first['card_id']]['productions'] = [{'model_card_id': card['id'], 'role': 'alternative'}]
            owners[second['card_id']]['productions'].pop()
            data['cards'].append({'id': 'manual-video', 'type': 'model.video'})
            manual_segment = {'model_card_id': 'manual-video', 'role': 'segment'}
            owners[second['card_id']]['productions'].append(manual_segment)
            data['groups'] = [group for group in data['groups'] if group['kind'] != 'stack']
            for group in data['groups']:
                group['card_ids'] = [key for key in group['card_ids'] if key not in (card['id'], ungrouped)]
            data['groups'].append({'id': 'manual-model-group', 'name': '人工制作组', 'card_ids': [card['id']]})
            await read_data(client, 'PUT', video_path, {'request_id': 'manual', 'expected_revision': video['revision'], 'document': data})
            edited = await read_data(client, 'GET', append_canvas_path(video_path, f"/cards/{card['id']}/compile"))
            assert '分段动作举高' not in edited['text']
            before_reextract = await read_data(client, 'GET', video_path)
            rerun = await read_data(client, 'POST', endpoint + canvas_url('/canvases/') + video['id'] + '/storyboards',
                {'request_id': 'repeat-segmented', 'text_model_id': 'scope-text', 'production_model_id': 'scope-video'})
            await work()
            application = endpoint + '/storyboards/' + rerun['task_id']
            candidate = await read_data(client, 'GET', application)
            assert candidate['pending_application'] and candidate['status'] == 'succeeded', candidate
            choice = {'expected_revision': before_reextract['revision']}
            diff = await read_data(client, 'POST', application + '/diff', choice)
            assert any(item['id'] == card['id'] and item['manually_edited'] for item in diff['modified'])
            assert any(ungrouped in line and '未关联' in line for line in diff['production_changes'])
            assert any(card['id'] in line and '备选拍法' in line and line.endswith('制作片段 3') for line in diff['production_changes'])
            if overwrite:
                choice['overwrite_productions'] = True
                preview = await read_data(client, 'POST', application + '/diff', choice)
                assert preview['production_changes'] == diff['production_changes']
                assert preview['continuity_review']['stale']
                assert (await client.post(application + '/apply', json=choice)).status_code == 409
                recheck = await read_data(client, 'POST', application + '/retry',
                                          {'request_id': 'review-production', 'review_plan': choice})
                await work()
                application = endpoint + '/storyboards/' + recheck['task_id']
                checked = await read_data(client, 'GET', application)
                assert checked['status'] == 'succeeded', checked
            merged = await read_data(client, 'POST', application + '/apply', choice)
            assert await read_data(client, 'POST', application + '/apply', choice) == merged
            for target in (first, second):
                actual = next(item for item in merged['document']['cards'] if item['id'] == target['card_id'])
                expected = [{'model_card_id': key, 'role': 'segment'} for key in target['model_card_ids']]
                if target is second:
                    expected.insert(1, manual_segment)
                assert actual['productions'] == (expected if overwrite else owners[target['card_id']]['productions'])
            assert merged['document']['storyboard']['shots'][1]['segments'] == second['segments']
            groups = merged['document']['groups']
            assert [group['id'] for group in groups if card['id'] in group['card_ids']] == ['manual-model-group']
            assert all(ungrouped not in group['card_ids'] for group in groups)
            assert all(group['id'] != first['group_id'] for group in groups)
            after = await read_data(client, 'GET', append_canvas_path(video_path, f"/cards/{card['id']}/compile"))
            assert after['text'].startswith('人工调整的分段动作') and '分段动作举高' not in after['text']
            assert [item['file_id'] for item in after['media']] == ['image1']
            undo = await read_data(client, 'POST', application + '/restore',
                {'request_id': 'undo-segmented', 'expected_revision': merged['revision'], 'direction': 'undo',
                 'document': before_reextract['document']})
            assert undo['document'] == before_reextract['document']

            for path, key in [(image_path, first_model), *[(video_path, key) for key in second['model_card_ids']]]:
                preview = await read_data(client, 'POST', path + '/precheck', {'card_id': key})
                await read_data(client, 'POST', path + '/runs', {'request_id': 'produce-' + key,
                                                               'preview_token': preview['preview_token']})
                runtime = await read_data(client, 'GET', path + '/runtime')
                node, = [item for run in runtime['runs'] for item in run['nodes'] if item['card_id'] == key]
                assert node['basis']['input']['text'] == preview['input']['text']
                assert node['basis']['input']['media'][0]['file_id'] == 'image1'

        finally:
            worker.text_pool.shutdown(wait=False)


@pytest.mark.asyncio
async def test_parked_van_still_informs_the_offscreen_detail_shot(tmp_path, monkeypatch, image_storage):
    """The van remains a reference in the detail shot without becoming a visible participant."""
    alley = '雨夜，白色面包车停在胡同里。'
    wait = '张三站在车旁等候。'
    detail = '他右手握着甩棍。'
    original = alley + wait + detail
    state = '张三保持在车旁，白色面包车留在画外'

    class ControlledModel:
        def __init__(self, **_kwargs):
            pass

        def invoke(self, messages, **_options):
            if response := video_prompt_response(messages):
                return response
            if 'storyboard_draft' in json.loads(messages[1].content):
                return SimpleNamespace(content='{"issues": []}')
            args = json.loads(messages[1].content)
            if 'mode' not in args:
                output = {'objects': [{'kind': 'prop', 'name': '白色面包车', 'description': '停在胡同的车',
                                       'excerpt': '白色面包车停在胡同里', 'asset_id': 'parked-van'}]}
            else:
                van = args['objects'][0]['id']
                output = {'missed_objects': [{'id': 'person', 'kind': 'character', 'name': '张三', 'excerpt': wait}],
                          'shots': [{'id': 'alley', 'excerpt': alley, 'object_ids': [van]},
                                    {'id': 'wait', 'excerpt': wait, 'object_ids': ['person', van]},
                                    {'id': 'detail', 'excerpt': detail, 'object_ids': ['person']}],
                          'designs': [{'id': 'parked-van', 'topic': 'continuity', 'object_id': van,
                                       'fields': {'before': {'state': 'fact', 'text': '白色面包车停在胡同里',
                                                             'excerpt': alley, 'scope': {'shot_ids': ['detail']}},
                                                  'following_constraints': {'state': 'proposal', 'text': state,
                                                                            'scope': {'shot_ids': ['detail']}}}}]}
            return SimpleNamespace(content=json.dumps(output, ensure_ascii=False))

    image_storage['files/space.png'] = (result_png(b'space'), 'image/png', {})
    monkeypatch.setattr('app.task_worker.build_langchain_chat', ControlledModel)
    async with database(tmp_path) as sessions, client_for(sessions) as client:
        async with sessions.begin() as db:
            (await db.get(Chapter, 'ch1')).raw_text = original
            db.add_all([Provider(tenant_id="default", id='rain-text', provider_key='openai', name='openai', base_url='https://fixture.test/v1', api_key='test'),
                        Provider(tenant_id="default", id='rain-video', provider_key='vidu', name='vidu', base_url='https://fixture.test/v1', api_key='test'),
                        Prop(tenant_id="default", id='parked-van', project_id='p1', name='白色面包车', style='真人都市')])
            await db.flush()
            db.add_all([Model(id='rain-text-model', name='text', category='text', provider_id='rain-text'),
                        Model(id='rain-video-model', name='viduq2', category='video', provider_id='rain-video'),
                        ProjectPropLink(project_id='p1', prop_id='parked-van'),
                        PropImage(prop_id='parked-van', file_id='image1', is_primary=True)])
        chapter_path = '/api/v1/studio/projects/p1/directing/chapters/ch1'
        chapter = await read_data(client, 'GET', chapter_path)
        scene = await read_data(client, 'POST', chapter_path + '/sequences', {'title': '车旁等候', 'position': 0,
            'source_version': chapter['source_version'], 'span': {'start': 0, 'end': len(original)}})
        endpoint = chapter_path + '/sequences/' + scene['id']
        worker = TaskWorker(sessions)
        try:
            await read_data(client, 'POST', endpoint + '/objects/extractions/tasks', {'request_id': 'rain-objects', 'model_id': 'rain-text-model'})
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
            objects = await read_data(client, 'GET', endpoint + '/objects')
            await read_data(client, 'PUT', endpoint + '/objects/' + objects['objects'][0]['id'],
                            {'expected_revision': objects['revision'], 'asset_id': 'parked-van'})
            task = await read_data(client, 'POST', endpoint + '/storyboards', {'request_id': 'rain-storyboard',
                'text_model_id': 'rain-text-model', 'production_model_id': 'rain-video-model'})
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
            finished = await read_data(client, 'GET', endpoint + '/storyboards/' + task['task_id'])
            assert finished['status'] == 'succeeded', finished
            candidate = finished['candidate']
            path = canvas_url('/api/v1/studio/generation-canvases/p1/') + task['canvas_id']
            await read_data(client, 'PUT', path, {'request_id': 'storyboard:' + task['task_id'],
                'expected_revision': candidate['base_revision'], 'document': candidate['document']})
            document = (await read_data(client, 'GET', path))['document']
            story = document['storyboard']
            van = next(row for row in story['objects'] if row['origin'] == 'prepared')
            for index, shot in enumerate(story['shots']):
                check = await read_data(client, 'POST', path + '/precheck', {'card_id': shot['model_card_ids'][0]})
                assert check['can_run'], check['diagnostics']
                assert [item['file_id'] for item in check['input']['media']] == ['image1']
                assert (state in check['input']['text']) == (index == 2)
            assert not any(edge['source_card'] == van['description_card_id'] and edge['target_card'] == story['shots'][2]['card_id']
                           for edge in document['edges'])
        finally:
            worker.text_pool.shutdown(wait=False)

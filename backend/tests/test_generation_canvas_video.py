"""Video purpose compilation through the public canvas compiler."""
from tests.canvas_prompt_fixtures import bind_document_prompts
from tests.canvas_urls import canvas_params
from app.schemas.generation_canvas import CanvasDocument, CanvasModelCapability, TextContentCard, GenerationCanvasEdge, PromptReference
from app.services.generation_canvas.compiler import compile_card


def document(segments):
    return CanvasDocument.model_validate(bind_document_prompts({'id': 'c', 'project_id': 'p', 'name': 'Video', 'cards': [
        {'id': source, 'type': 'content.image', 'file_id': source} for source in ['a', 'b', 'unused']
    ] + [{'id': 'v', 'type': 'model.video', 'config': {'ratio': '16:9'}, 'prompt': {'segments': segments}}],
        'edges': [{'id': source, 'source_card': source, 'source_port': 'image', 'target_card': 'v', 'target_port': 'subject_image'} for source in ['unused', 'b', 'a']],
        'input_order': {'v': {'subject_image': ['unused', 'b', 'a']}}}))


def ref(source, suffix=''):
    return {'kind': 'reference', 'id': source + suffix, 'source': {'canvas_id': 'c', 'card_id': source, 'port_id': 'image', 'position': 0}}


def instruction(command, sources, name=None, suffix=''):
    return {'kind': 'instruction', 'id': command + suffix, 'command': command, 'parameters': {'name': name} if name is not None else {}, 'references': [ref(source, command + suffix) for source in sources]}


def test_video_purposes_preserve_frame_order_and_do_not_require_body_references():
    from app.services.generation_canvas.compiler import video_media
    doc = document([instruction('首帧参考', ['a']), instruction('尾帧参考', ['b']), instruction('关键帧参考', ['a', 'b'])])
    compiled = compile_card(doc, 'v')
    media = video_media(doc, 'v', compiled)
    assert media.model_dump() == {'frames': {'first': {'file_id': 'a', 'media_kind': 'image', 'ordinal': 0},
        'last': {'file_id': 'b', 'media_kind': 'image', 'ordinal': 0}, 'keys': [
            {'file_id': 'a', 'media_kind': 'image', 'ordinal': 0}, {'file_id': 'b', 'media_kind': 'image', 'ordinal': 1}]}, 'subjects': []}
    assert compiled.can_run
    assert [item.file_id for item in compiled.media] == ['b', 'a']


def test_unique_named_subject_preserves_body_and_same_name_coalesces():
    from app.services.generation_canvas.compiler import video_media
    doc = document([{'id': 'before', 'kind': 'text', 'text': '让 '}, ref('a', 'body'),
        {'id': 'after', 'kind': 'text', 'text': ' 中的人物转身。'}, instruction('主体参考', ['a'], '张三'), instruction('主体参考', ['b'], '张三', 'again')])
    compiled = compile_card(doc, 'v')
    assert compiled.text == '让 @张三 中的人物转身。'
    assert [(item.name, [ref.file_id for ref in item.media]) for item in video_media(doc, 'v', compiled).subjects] == [('张三', ['a', 'b'])]


def test_implicit_and_multiple_group_material_keeps_actual_media_alias():
    from app.services.generation_canvas.compiler import video_media
    doc = document([ref('a', 'body'), ref('b', 'body'), instruction('主体参考', ['a'], '甲'), instruction('主体参考', ['a'], '乙', 'second')])
    compiled = compile_card(doc, 'v')
    assert compiled.text == '@media2@media1'
    assert [(item.name, [ref.file_id for ref in item.media]) for item in video_media(doc, 'v', compiled).subjects] == [('甲', ['a']), ('乙', ['a']), ('media1', ['b']), ('media2', ['a'])]


def test_implicit_subject_alias_avoids_later_explicit_name_without_merging_media():
    doc = document([ref('a', 'body'), instruction('主体参考', ['b'], 'media1')])
    doc.input_order['v']['subject_image'] = ['a', 'b', 'unused']
    cap = CanvasModelCapability(model_id='m', modality='video', input_ports=['subject_image'],
        ratios=['16:9'], max_images_per_subject=1, max_subjects=2)
    compiled = compile_card(doc, 'v', capability=cap)
    assert compiled.can_run, compiled.diagnostics
    assert compiled.text == '@media2'
    assert [(group.name, [item.file_id for item in group.media]) for group in compiled.video_media.subjects] == [
        ('media1', ['b']), ('media2', ['a'])]


def test_multiple_implicit_aliases_avoid_casefolded_explicit_groups_and_keep_shared_media():
    doc = document([ref('a', 'body'), ref('b', 'body'), ref('unused', 'body'),
        instruction('主体参考', ['a'], 'Media2'), instruction('主体参考', ['a'], 'media3', 'second'),
        instruction('主体参考', ['unused'], 'mEdIa1', 'third'), instruction('主体参考', ['unused'], 'MEDIA1', 'same')])
    compiled = compile_card(doc, 'v')
    assert compiled.can_run, compiled.diagnostics
    assert compiled.text == '@media5@media4@mEdIa1'
    assert [(group.name, [item.file_id for item in group.media]) for group in compiled.video_media.subjects] == [
        ('Media2', ['a']), ('media3', ['a']), ('mEdIa1', ['unused']), ('media4', ['b']), ('media5', ['a'])]


def test_frame_subject_combination_and_group_limits_locate_stable_instruction():
    doc = document([instruction('首帧参考', ['a']), instruction('主体参考', ['b', 'a'], '张三')])
    cap = CanvasModelCapability(model_id='m', modality='video', input_ports=['text', 'first_frame', 'subject_image'], ratios=['16:9'], max_images_per_subject=1)
    compiled = compile_card(doc, 'v', capability=cap)
    assert not compiled.can_run
    assert [item.model_dump() for item in compiled.diagnostics] == [
        {'code': code, 'message': message, 'severity': 'error',
         'target': {'card_id': 'v', 'segment_id': '主体参考', 'path': ['prompt', 'segments', '主体参考']}, 'blocks': ['run']}
        for code, message in [('UNSUPPORTED_REFERENCE_COMBINATION', '当前模型不支持主体与帧参考组合'),
                              ('SUBJECT_LIMIT_EXCEEDED', '主体参考数量超出模型限制')]]


import asyncio
import base64
import json
import httpx
import pytest
from tests.generation_canvas_reference_fixtures import reference_image_sources
from app.models.llm import Model, Provider
from tests.test_generation_canvas_runs import runtime  # noqa: F401
from tests.test_generation_canvas_images import image_storage  # noqa: F401


async def save_video_inputs(runtime, provider='volcengine', segments=None, named=False, *, select_after_save=False, side_object_id="alice"):
    from app.api.v1.routes.studio.files import router
    runtime.app.include_router(router, prefix='/files')
    files = []
    for name, content, mime in [('a.png', b'first-image', 'image/png'), ('b.png', b'last-image', 'image/png'), ('ref.mp4', b'video-with-audio', 'video/mp4')]:
        result = await runtime.client.post('/files/upload', files={'file': (name, content, mime)}, data={'project_id': runtime.project_id, 'usage_kind': 'canvas_upload', 'source_ref': runtime.canvas_id})
        assert result.status_code == 201, result.text
        files.append(result.json()['data']['id'])
    async with runtime.sessions.begin() as db:
        model = await db.get(Model, runtime.model_id)
        model.category, model.name, model.params = 'video', 'viduq2-pro' if provider == 'vidu' else 'doubao-seedance', {}
        selected = await db.get(Provider, runtime.provider_id)
        selected.provider_key = provider
    doc = runtime.document
    doc['cards'] = [{'id': source, 'type': 'content.' + kind, 'file_id': file} for source, kind, file in zip(['a', 'b', 'clip'], ['image', 'image', 'video'], files)] + [
        {'id': 'v', 'type': 'model.video', 'model_id': runtime.model_id, 'config': {'ratio': '16:9', 'seconds': 5, 'seed': 7}, 'prompt': {'segments': segments or [instruction('首帧参考', ['a']), instruction('尾帧参考', ['b']), instruction('关键帧参考', ['b', 'a'])]}}]
    # Rebind helper identities to the actual canvas, never use display indices.
    for segment in doc['cards'][-1]['prompt']['segments']:
        for reference in ([segment] if segment['kind'] == 'reference' else segment.get('references', [])):
            reference['source']['canvas_id'] = runtime.canvas_id
    doc['edges'] = [{'id': source, 'source_card': source, 'source_port': kind, 'target_card': 'v', 'target_port': port} for source, kind, port in [('a', 'image', 'first_frame'), ('b', 'image', 'key_frame'), ('clip', 'video', 'subject_video')]]
    if provider == 'vidu':
        doc['edges'] = [{'id': source, 'source_card': source, 'source_port': kind, 'target_card': 'v', 'target_port': port} for source, kind, port in [('a', 'image', 'subject_image'), ('b', 'image', 'subject_image'), ('clip', 'video', 'subject_video')]]
        doc['input_order'] = {'v': {'subject_image': ['b', 'a'], 'subject_video': ['clip']}}
    else:
        doc['edges'] = doc['edges'][:2]
        doc['input_order'] = {'v': {'first_frame': ['a'], 'key_frame': ['b']}}
    if named:
        # JSON object member order can change on persistence; the edge arrays retain order.
        doc['input_order']['v'] = dict(reversed(list(doc['input_order']['v'].items())))
        doc['cards'][0] = {'id': 'a', 'type': 'reference.character', 'name': '小雪正面', 'object_id': 'alice', 'image_binding': {'file_id': files[0]}}
        doc['cards'][1] = {'id': 'b', 'type': 'reference.character', 'name': '小雪侧面', 'object_id': side_object_id, 'angle': '侧面', 'image_binding': {'file_id': files[1]}}
    reference_image_sources(doc)
    if select_after_save:
        doc['cards'][-1]['model_id'] = None
    response = await runtime.client.put(runtime.url, json={'request_id': 'video', 'expected_revision': 1, 'document': bind_document_prompts(doc)})
    assert response.status_code == 200, response.text
    if select_after_save:
        doc['cards'][-1]['model_id'] = runtime.model_id
        selected = await runtime.client.put(runtime.url, json={'request_id': 'select-video', 'expected_revision': 2, 'document': doc})
        assert selected.status_code == 200, selected.text


async def setup_video(runtime, provider='volcengine', segments=None, can_run=True, named=False, *, select_after_save=False, side_object_id="alice"):
    await save_video_inputs(runtime, provider, segments, named, select_after_save=select_after_save, side_object_id=side_object_id)
    preview = (await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'v'})).json()['data']
    assert preview['can_run'] is can_run, preview
    if not can_run:
        return preview
    accepted = await runtime.client.post(runtime.url + '/runs', json={'request_id': 'video-run', 'preview_token': preview['preview_token']})
    assert accepted.status_code == 200, accepted.text
    return accepted.json()['data'], preview


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['sqlite', 'mysql'], indirect=True)
@pytest.mark.parametrize(('named', 'restore'), [(False, False), (True, False), (False, True)])
async def test_actual_worker_video_frame_fields_and_every_poll_keep_original_target(runtime, image_storage, monkeypatch, named, restore):
    accepted, preview = await setup_video(runtime, named=named)
    rejected = await runtime.client.delete(runtime.url, params={**canvas_params(runtime.url), **({'expected_revision': 2})})
    assert rejected.status_code == 409 and rejected.json()['detail']['code'] == 'RUN_SCOPE_BUSY'
    assert preview['input']['video_media']['frames']['keys'][0]['file_id'] != preview['input']['video_media']['frames']['first']['file_id']
    changed = (await runtime.client.get(runtime.url)).json()['data']['document']
    next(card for card in changed['cards'] if card['id'] == 'v')['config']['seconds'] = None
    if named:
        changed['cards'][0]['name'] = '新名字'
        changed['cards'][1]['angle'] = '背面'
    saved = await runtime.client.put(runtime.url, json={'request_id': 'edit-after-acceptance', 'expected_revision': 2, 'document': changed})
    assert saved.status_code == 200, saved.text

    calls = []
    video_bytes = b'complete-video-original-audio-track'
    def provider(request):
        calls.append(request)
        if request.method == 'POST':
            return httpx.Response(200, json={'id': 'remote-video'})
        if request.url.host == 'media.test':
            return httpx.Response(200, content=video_bytes, headers={'Content-Type': 'video/mp4'})
        polls = sum(call.method == 'GET' and call.url.host == 'frozen.test' for call in calls)
        return httpx.Response(200, json={'status': 'running'} if polls == 1 else {'status': 'succeeded', 'content': {'video_url': 'https://media.test/video.mp4'}})
    from app.task_worker import TaskWorker
    from app.services.task_service import utcnow
    from datetime import timedelta
    clock = [utcnow()]
    monkeypatch.setattr('app.task_worker.utcnow', lambda: clock[0])
    monkeypatch.setattr('app.services.task_service.utcnow', lambda: clock[0])
    async with httpx.AsyncClient(transport=httpx.MockTransport(provider)) as client:
        worker = TaskWorker(runtime.sessions, client=client)
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())
        await asyncio.sleep(0)
        async with runtime.sessions.begin() as db:
            selected = await db.get(Provider, runtime.provider_id)
            selected.api_key = 'changed'
            if named:
                model = await db.get(Model, runtime.model_id)
                model.name = 'changed'
        if restore:
            video_card = next(card for card in changed['cards'] if card['id'] == 'v')
            video_card['config']['seconds'] = 5
            changed['display_titles'] = {'card:v': '改名后恢复原时长'}
            restored = await runtime.client.put(runtime.url, json={
                'request_id': 'restore-video', 'expected_revision': 3, 'document': changed})
            assert restored.status_code == 200, restored.text
        clock[0] += timedelta(seconds=1)
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())
        await asyncio.sleep(0)
        clock[0] += timedelta(seconds=10)
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())
        worker.text_pool.shutdown(wait=False)
    assert len(calls) == 4
    assert [str(call.url) for call in calls[:3]] == ['https://frozen.test/v1/contents/generations/tasks', 'https://frozen.test/v1/contents/generations/tasks/remote-video', 'https://frozen.test/v1/contents/generations/tasks/remote-video']
    assert [call.headers['authorization'] for call in calls[:3]] == ['Bearer private-secret', 'Bearer changed', 'Bearer changed']
    body = json.loads(calls[0].content)
    if named:
        assert body['content'].pop(0) == {'type': 'text', 'text': '人物·小雪正面 = 首帧（正面）\n人物·小雪正面 = 关键帧 2（正面）\n人物·小雪侧面 = 尾帧（侧面）\n人物·小雪侧面 = 关键帧 1（侧面）'}
    assert body == {'model': 'doubao-seedance', 'ratio': '16:9', 'duration': 5, 'seed': 7, 'content': [
        {'type': 'image_url', 'role': role, 'image_url': {'url': 'data:image/png;base64,' + base64.b64encode(value).decode()}} for role, value in [('first_frame', b'first-image'), ('last_frame', b'last-image'), ('key_frame', b'last-image'), ('key_frame', b'first-image')]]}
    assert image_storage['generated/' + accepted['task_ids'][0] + '/0'][0] == video_bytes
    state = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
    node = state['runs'][0]['nodes'][0]
    assert node['status'] == 'succeeded' and node['result_set_id']
    assert node['current_output_updated'] is restore
    if restore:
        published, = state['current_outputs']['v']
        assert published['result_set_id'] == node['result_set_id'] and published['basis_current']
    else:
        assert 'v' not in state['current_outputs']
    video, = node['outputs']
    assert video['result_set_id'] == node['result_set_id'] and video['available']
    assert node['basis']['card']['config']['seconds'] == 5
    reopened = (await runtime.client.get(runtime.url)).json()['data']['document']
    assert next(card for card in reopened['cards'] if card['id'] == 'v')['config']['seconds'] == (5 if restore else None)
    saved = await runtime.client.get(runtime.url + f"/runs/{accepted['run_id']}/nodes/{node['id']}/outputs/0/content")
    assert saved.status_code == 200, saved.text
    assert saved.json()['data']['type'] == 'content.video'


@pytest.mark.asyncio
@pytest.mark.parametrize(('mode', 'expected_prompt', 'names'), [
    ('implicit', '让 @media1 中的人物转身，保留 [media:1]。', ['media1']),
    ('collision', '让 @media3 中的人物转身，保留 [media:1]。', ['MeDiA2', 'media3']),
    ('unique', '让 @张三 中的人物转身，保留 [media:1]。', ['张三']),
    ('multiple', '让 @media2 中的人物转身，保留 [media:1]。', ['张三', '李四', 'media2']),
])
async def test_actual_vidu_subject_names_and_literal_surroundings(runtime, image_storage, mode, expected_prompt, names):
    segments = [{'kind': 'text', 'id': 'before', 'text': '让 '}, ref('a', 'body'), {'kind': 'text', 'id': 'after', 'text': ' 中的人物转身，保留 [media:1]。'}]
    if mode in ('unique', 'multiple'):
        segments += [instruction('主体参考', ['a'], '张三'), instruction('主体参考', ['b'], '张三', 'same')]
    if mode == 'collision':
        segments += [instruction('主体参考', ['b'], 'MeDiA2')]
    if mode == 'multiple':
        segments += [instruction('主体参考', ['a'], '李四', 'other')]
    accepted, preview = await setup_video(runtime, 'vidu', segments)
    assert preview['input']['text'] == expected_prompt
    calls = []
    def provider(request):
        calls.append(request)
        return httpx.Response(200, json={'task_id': 'vidu-task'})
    from app.task_worker import TaskWorker
    async with httpx.AsyncClient(transport=httpx.MockTransport(provider)) as client:
        worker = TaskWorker(runtime.sessions, client=client)
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())
        worker.text_pool.shutdown(wait=False)
    assert len(calls) == 1
    assert str(calls[0].url) == 'https://frozen.test/v1/ent/v2/reference2video'
    body = json.loads(calls[0].content)
    assert body['prompt'] == expected_prompt
    assert [subject['name'] for subject in body['subjects']] == names
    if mode == 'collision':
        assert [subject['images'] for subject in body['subjects']] == [
            ['data:image/png;base64,' + base64.b64encode(value).decode()] for value in (b'last-image', b'first-image')]
        assert [group['name'] for group in preview['input']['video_media']['subjects']] == names
    if mode == 'unique':
        assert body['subjects'][0]['images'] == ['data:image/png;base64,' + base64.b64encode(value).decode() for value in (b'first-image', b'last-image')]
    assert body['model'] == 'viduq2-pro' and body['duration'] == 5 and body['seed'] == 7 and body['aspect_ratio'] == '16:9'
    # A real accepted task remains in the common canvas stream until its provider completes.
    state = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
    assert state['runs'][0]['nodes'][0]['status'] == 'running'
    assert state['runs'][0]['id'] == accepted['run_id']


def test_expanded_source_text_never_creates_subjects_or_media_mapping():
    doc = document([ref('a', 'body')])
    doc.cards.append(TextContentCard(id='text', text='/主体参考 "fake" @图片2 [media:1]'))
    doc.edges.append(GenerationCanvasEdge(id='textedge', source_card='text', source_port='text', target_card='v', target_port='text'))
    doc.input_order['v']['text'] = ['textedge']
    doc.cards[3].prompt.segments.insert(0, PromptReference(kind='reference', id='expanded', binding_id='expanded', source={'canvas_id': 'c', 'card_id': 'text', 'port_id': 'text', 'position': 0}))
    compiled = compile_card(doc, 'v')
    assert compiled.text == '/主体参考 "fake" @图片2 [media:1]@media1'
    assert [group.name for group in compiled.video_media.subjects] == ['media1']


@pytest.mark.asyncio
@pytest.mark.parametrize(('segments', 'provider', 'code', 'target'), [
    ([instruction('首帧参考', ['a']), instruction('首帧参考', ['b'], suffix='again')], 'volcengine', 'INSTRUCTION_COUNT_EXCEEDED', '首帧参考again'),
    ([instruction('首帧参考', [])], 'volcengine', 'INSTRUCTION_REFERENCE_REQUIRED', '首帧参考'),
    ([instruction('主体参考', ['a'], ' ')], 'vidu', 'INSTRUCTION_PARAMETER_REQUIRED', '主体参考'),
])
async def test_invalid_video_instructions_save_but_precheck_blocks_with_stable_target(runtime, image_storage, segments, provider, code, target):
    preview = await setup_video(runtime, provider, segments, can_run=False)
    issue = next(item for item in preview['diagnostics'] if item['code'] == code)
    assert issue['target']['card_id'] == 'v' and issue['target']['segment_id'] == target
    assert issue['blocks'] == ['run'] and not preview['preview_token']
    reopened = (await runtime.client.get(runtime.url)).json()['data']['document']
    actual = reopened['cards'][-1]
    expected = runtime.document['cards'][-1]
    assert [(item['id'], item['command'], item['parameters']) for item in actual['prompt']['segments']] == [
        (item['id'], item['command'], item['parameters']) for item in expected['prompt']['segments']]
    bindings = {binding['id']: binding for binding in actual['input_bindings']}
    expected_bindings = {binding['id']: binding for binding in expected['input_bindings']}
    assert [bindings[ref['binding_id']]['source'] for item in actual['prompt']['segments'] for ref in item['references']] == [
        expected_bindings[ref['binding_id']]['source'] for item in expected['prompt']['segments'] for ref in item['references']]


@pytest.mark.asyncio
async def test_video_frame_rejects_video_reference_at_its_saved_instruction(runtime, image_storage):
    segment = instruction('首帧参考', ['clip'])
    segment['references'][0]['source']['port_id'] = 'video'
    preview = await setup_video(runtime, 'vidu', [segment], can_run=False)
    issue = next(item for item in preview['diagnostics'] if item['code'] == 'INSTRUCTION_REFERENCE_TYPE')
    assert issue['target'] == {'card_id': 'v', 'segment_id': '首帧参考', 'path': ['prompt', 'segments', '首帧参考', 'references', 'clip首帧参考']}


def test_seed_outside_standard_video_dto_range_blocks_before_acceptance():
    from app.services.generation_canvas.capabilities import parameter_diagnostics
    doc = document([])
    doc.cards[-1].config.seed = 4294967296
    cap = CanvasModelCapability(model_id='m', modality='video', input_ports=['text'], ratios=['16:9'], supports_seed=True)
    issues = parameter_diagnostics(doc.cards[-1], cap)
    assert [(item['code'], item['target']['path']) for item in issues] == [('INVALID_PARAMETER', ['config', 'seed'])]


@pytest.mark.asyncio
@pytest.mark.parametrize('kling_model, expected_ratio', [
    ('kling-3.0', None), ('kling-4.0', '16:9'), ('kling-4.0-flash', '16:9'),
])
async def test_switching_video_model_rechecks_first_frame_ratio(runtime, image_storage, kling_model, expected_ratio):
    accepted, original = await setup_video(runtime, 'vidu', [
        {'id': 'prompt', 'kind': 'text', 'text': '镜头缓慢推进'}, instruction('首帧参考', ['a']),
    ])
    assert original['model']['params']['ratio'] == '16:9'
    await runtime.client.post(runtime.url + f"/runs/{accepted['run_id']}/cancel")
    async with runtime.sessions.begin() as db:
        db.add(Provider(tenant_id='default', id='kling', provider_key='kling', name='Kling', base_url='https://video.test', api_key='fixture'))
        await db.flush()
        db.add(Model(id='replacement', name=kling_model, category='video', provider_id='kling'))

    current = (await runtime.client.get(runtime.url)).json()['data']
    current['document']['cards'][-1]['model_id'] = 'replacement'
    saved = await runtime.client.put(runtime.url, json={'request_id': 'switch-video-model',
        'expected_revision': current['revision'], 'document': current['document']})
    assert saved.status_code == 200, saved.text
    preview = (await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'v'})).json()['data']
    assert preview['can_run'], preview['diagnostics']
    assert preview['input']['video_media']['frames']['first'] == original['input']['video_media']['frames']['first']
    stored = (await runtime.client.get(runtime.url)).json()['data']['document']['cards'][-1]
    assert (stored['model_id'], stored['config']['ratio']) == ('replacement', '16:9')
    omitted = [issue for issue in preview['diagnostics'] if issue['code'] == 'VIDEO_PARAMETER_OMITTED'
               and issue['target']['path'] == ['config', 'ratio']]
    assert [issue['message'] for issue in omitted] == (
        ['当前模式本次不发送画幅，已保留卡片偏好'] if expected_ratio is None else []
    )
    assert preview['model']['params']['ratio'] == expected_ratio

    accepted = await runtime.client.post(runtime.url + '/runs', json={
        'request_id': 'run-replacement', 'preview_token': preview['preview_token'],
    })
    assert accepted.status_code == 200, accepted.text
    requests = []

    def capture(request):
        requests.append(json.loads(request.content))
        return httpx.Response(200, json={'code': 0, 'data': {'task_id': 'test-id'}})

    from app.task_worker import TaskWorker
    async with httpx.AsyncClient(transport=httpx.MockTransport(capture)) as client:
        worker = TaskWorker(runtime.sessions, client=client)
        try:
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
        finally:
            worker.text_pool.shutdown(wait=False)
    body, = requests
    assert body['settings'].get('aspect_ratio') == expected_ratio


@pytest.mark.asyncio
@pytest.mark.parametrize(('command', 'mode', 'endpoint'), [
    ('首帧参考', 'first_frame', 'img2video'),
    ('关键帧参考', 'key_frames', 'reference2video'),
])
@pytest.mark.parametrize('runtime', ['app-handler'], indirect=True)
async def test_video_output_options_apply_to_adopted_mode_and_provider_request(runtime, image_storage, command, mode, endpoint):
    accepted, _ = await setup_video(runtime, 'vidu', [instruction(command, ['a'])])
    await runtime.client.post(runtime.url + f"/runs/{accepted['run_id']}/cancel")
    async with runtime.sessions.begin() as db:
        model = await db.get(Model, runtime.model_id)
        model.capability_profile = {'video_modes': {
            'text_to_video': {'ratios': ['16:9']},
            mode: {
                'supported': False,
                'ratios': ['9:16'],
                'duration_by_resolution': {'720p': {'min_seconds': 4, 'max_seconds': 8}, '1080p': [5, 10]},
            },
        }}
    doc = (await runtime.client.get(runtime.url)).json()['data']['document']
    config = doc['cards'][-1]['config']
    config.update(ratio='2:1', resolution='1080p', seconds=8)
    response = await runtime.client.put(runtime.url, json={'request_id': 'wrong-output', 'expected_revision': 2, 'document': doc})
    assert response.status_code == 200, response.text
    preview = (await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'v'})).json()['data']
    assert preview['can_run'], preview['diagnostics']
    assert {tuple(issue['target'].get('path', [])) for issue in preview['diagnostics'] if issue['severity'] == 'warning'} >= {
        ('config', 'ratio'), ('config', 'seconds'),
    }
    assert any(issue['code'] == 'VIDEO_MODE_DECLARATION_MISMATCH' for issue in preview['diagnostics'])
    original = await runtime.client.post(runtime.url + '/runs', json={
        'request_id': 'submit-original-output', 'preview_token': preview['preview_token'],
    })
    assert original.status_code == 200, original.text
    requests = []
    def provider(request):
        requests.append((request.url.path, json.loads(request.content)))
        return httpx.Response(400, json={'message': 'mock provider rejected the original ratio'})

    from app.task_worker import TaskWorker
    async with httpx.AsyncClient(transport=httpx.MockTransport(provider)) as client:
        worker = TaskWorker(runtime.sessions, client=client)
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())
        worker.text_pool.shutdown(wait=False)
    (_, submitted), = requests
    assert preview['model']['params']['ratio'] == '2:1'
    assert submitted['aspect_ratio'] == '2:1'
    assert submitted['resolution'] == '1080p' and submitted['duration'] == 8
    state = (await runtime.client.get(runtime.url + "/runtime")).json()["data"]
    failed = next(run for run in state["runs"] if run["id"] == original.json()["data"]["run_id"])
    assert failed["nodes"][0]["status"] == "failed"

    config.update(ratio=None, resolution='720p', seconds=8)
    response = await runtime.client.put(runtime.url, json={'request_id': 'range-end', 'expected_revision': 3, 'document': doc})
    assert response.status_code == 200, response.text
    preview = (await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'v'})).json()['data']
    assert preview['can_run'], preview
    accepted = await runtime.client.post(runtime.url + '/runs', json={'request_id': 'active-mode', 'preview_token': preview['preview_token']})
    assert accepted.status_code == 200, accepted.text
    changed = await runtime.client.patch(f'/api/v1/llm/models/{runtime.model_id}', json={
        'capability_profile': {'video_modes': {mode: {'supported': False}}},
    })
    assert changed.status_code == 200, changed.text
    stale = await runtime.client.post(runtime.url + '/runs', json={
        'request_id': 'outdated-mode', 'preview_token': preview['preview_token'],
    })
    assert stale.status_code == 409, stale.text
    issue = stale.json()['data']
    assert issue['code'] == 'PREVIEW_STALE' and issue['target']['card_id'] == 'v'
    assert issue['target']['capability'] == 'video_output'
    assert issue['target']['path'] == ['config', 'ratio']

    requests = []
    def provider(request):
        requests.append((request.url.path, json.loads(request.content)))
        return httpx.Response(200, json={'task_id': 'active-mode-task', 'state': 'created'})
    from app.task_worker import TaskWorker
    async with httpx.AsyncClient(transport=httpx.MockTransport(provider)) as client:
        worker = TaskWorker(runtime.sessions, client=client)
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())
        worker.text_pool.shutdown(wait=False)
    path, body = requests[0]
    assert path.endswith(f'/ent/v2/{endpoint}')
    assert body['resolution'] == '720p' and body['duration'] == 8
    assert body['aspect_ratio'] == '16:9'
    assert body['images'] == ['data:image/png;base64,' + base64.b64encode(b'first-image').decode()]


async def save_video_audio(runtime, audio, declaration, prompt=None):
    async with runtime.sessions.begin() as db:
        model = await db.get(Model, runtime.model_id)
        model.category, model.name, model.params = 'video', 'viduq3-pro', {}
        model.capability_profile = {'video_modes': {'text_to_video': declaration}}
        provider = await db.get(Provider, runtime.provider_id)
        provider.provider_key = 'vidu'
    doc = (await runtime.client.get(runtime.url)).json()['data']['document']
    doc['cards'][0].update(id='v', type='model.video', config={'ratio': '16:9', 'audio': audio})
    if prompt:
        doc['cards'][0]['prompt'] = {'segments': [{'id': 'scene', 'kind': 'text', 'text': prompt}]}
        doc['cards'].append({'id': 'notes', 'type': 'content.text', 'text': '独立声音笔记：风铃响起。'})
    saved = await runtime.client.put(runtime.url, json={'request_id': 'set-audio', 'expected_revision': 1, 'document': doc})
    assert saved.status_code == 200, saved.text
    response = await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'v'})
    assert response.status_code == 200, response.text
    return response.json()['data']


@pytest.mark.asyncio
@pytest.mark.parametrize(('audio', 'declaration'), [
    (True, {'native_audio_output': False}), (False, {'audio_switch': False}),
])
async def test_canvas_video_audio_explicit_choice_overrides_declaration(runtime, audio, declaration):
    preview = await save_video_audio(runtime, audio, declaration)
    assert preview['can_run'] and preview['preview_token']
    assert preview['model']['params']['audio'] is audio
    warning, = preview['diagnostics']
    assert warning['severity'] == 'warning'
    assert warning['target']['path'] == ['config', 'audio']
    assert not warning['blocks']
    persisted = (await runtime.client.get(runtime.url)).json()['data']['document']['cards'][0]
    assert persisted['config']['audio'] is audio


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['app-handler'], indirect=True)
async def test_stale_video_audio_locates_setting_without_admitting_run(runtime):
    before = await save_video_audio(runtime, True, {})
    assert before['can_run']
    changed = await runtime.client.patch(f'/api/v1/llm/models/{runtime.model_id}', json={
        'capability_profile': {'video_modes': {'text_to_video': {'native_audio_output': False}}},
    })
    assert changed.status_code == 200, changed.text
    response = await runtime.client.post(runtime.url + '/runs', json={
        'request_id': 'outdated-audio', 'preview_token': before['preview_token'],
    })
    assert response.status_code == 409, response.text
    issue = response.json()['data']
    assert issue['code'] == 'PREVIEW_STALE'
    assert issue['target'] == {'card_id': 'v', 'path': ['config', 'audio'], 'capability': 'video_audio'}
    assert '重新预检' in issue['message']
    assert not (await runtime.client.get(runtime.url + '/runtime')).json()['data']['runs']
    saved = (await runtime.client.get(runtime.url)).json()['data']
    assert saved['revision'] == before['revision']
    assert saved['document']['cards'][0]['config']['audio'] is True


@pytest.mark.asyncio
@pytest.mark.parametrize(('audio', 'declaration'), [
    (None, {'audio_switch': False}), (True, {}), (False, {}), (None, {'native_audio_output': False}),
    (True, {'native_audio_output': False, 'audio_switch': False}), (False, {'native_audio_output': False}),
])
@pytest.mark.parametrize('runtime', ['app-handler'], indirect=True)
async def test_video_audio_sends_default_or_explicit_choice_to_supplier(runtime, audio, declaration):
    text = '打开信封，停顿两秒。林雪用普通话说：“回家吧。”随后推门，门铃声响起。'
    preview = await save_video_audio(runtime, audio, declaration, text)
    assert preview['can_run'] and preview['input']['text'] == text
    notices = [issue for issue in preview['diagnostics'] if issue['code'] == 'NATIVE_AUDIO_OUTPUT_UNAVAILABLE']
    if declaration.get('native_audio_output') is False:
        assert notices and '不支持原生声音' in notices[0]['message']
    elif audio is False:
        assert notices and '关闭声音' in notices[0]['message']
    elif audio is True:
        assert not notices
    assert all(not item['blocks'] and '音轨' in item['message'] for item in notices)
    accepted = await runtime.client.post(runtime.url + '/runs', json={
        'request_id': 'audio-run', 'preview_token': preview['preview_token'],
    })
    assert accepted.status_code == 200, accepted.text
    changed = await runtime.client.patch(f'/api/v1/llm/models/{runtime.model_id}', json={
        'capability_profile': {'video_modes': {'text_to_video': {'supported': False}}},
    })
    assert changed.status_code == 200, changed.text
    requests = []
    def supplier(request):
        requests.append((request.url.path, json.loads(request.content)))
        return httpx.Response(200, json={'task_id': 'audio-run', 'state': 'created'})
    from app.task_worker import TaskWorker
    async with httpx.AsyncClient(transport=httpx.MockTransport(supplier)) as client:
        worker = TaskWorker(runtime.sessions, client=client)
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())
        worker.text_pool.shutdown(wait=False)
    assert len(requests) == 1
    path, body = requests[0]
    assert path.endswith('/ent/v2/text2video')
    assert body['prompt'] == text
    assert preview['model']['params']['audio'] is audio
    if audio is None:
        assert 'audio' not in body
    else:
        assert body['audio'] is audio


@pytest.mark.asyncio
@pytest.mark.parametrize(('text', 'warning'), [
    ('从远景推近，保持安静。', False),
    ('无对白，无背景音乐。音效留到后期制作。', False),
    ('没有对白，第三秒响起脚步声。', True),
    ('她用法语低声说：“回来。”', True),
])
async def test_spoken_prompt_uses_only_current_body_for_audio_warning(runtime, text, warning):
    preview = await save_video_audio(runtime, False, {}, text)
    assert preview['can_run'] and preview['input']['text'] == text
    assert any(issue['code'] == 'NATIVE_AUDIO_OUTPUT_UNAVAILABLE' for issue in preview['diagnostics']) is warning


@pytest.mark.asyncio
async def test_declaration_does_not_block_an_encodable_reference_kind_or_count(runtime, image_storage):
    await setup_video(runtime, 'vidu', [instruction('主体参考', ['a'], '演员')])
    async with runtime.sessions.begin() as db:
        model = await db.get(Model, runtime.model_id)
        model.capability_profile = {'video_modes': {'subject_reference': {'reference_kinds': ['image'], 'max_references': 1}}}
    doc = (await runtime.client.get(runtime.url)).json()['data']['document']
    assert any(edge['source_card'] == 'clip' and edge['target_port'] == 'subject_video' for edge in doc['edges'])
    video = doc['cards'][-1]
    video['input_bindings'].append({
        'id': 'unsupported-video', 'input_port': 'subject_video', 'subject_name': '演员',
        'source': {'canvas_id': runtime.canvas_id, 'card_id': 'clip', 'port_id': 'video', 'position': 0},
    })
    response = await runtime.client.put(runtime.url, json={'request_id': 'image-only', 'expected_revision': 2, 'document': doc})
    assert response.status_code == 200, response.text
    persisted = (await runtime.client.get(runtime.url)).json()['data']['document']
    assert any(edge['source_card'] == 'clip' for edge in persisted['edges'])
    assert [binding['input_port'] for binding in persisted['cards'][-1]['input_bindings']] == ['subject_image', 'subject_video']
    preview = (await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'v'})).json()['data']
    assert preview['can_run'], preview['diagnostics']
    assert [ref['media_kind'] for ref in preview['input']['video_media']['subjects'][0]['media']] == ['image', 'video']
    warnings = [issue for issue in preview['diagnostics'] if issue['code'] == 'VIDEO_REFERENCE_DECLARATION_MISMATCH']
    assert any('参考素材数量' in issue['message'] for issue in warnings)
    assert any('主体参考视频' in issue['message'] for issue in warnings)


@pytest.mark.asyncio
@pytest.mark.parametrize('change', ['new-card', 'model-switch', 'reuse-id', 'partial-instruction'])
async def test_new_adoption_projected_to_selected_video_route(runtime, image_storage, change):
    await setup_video(runtime, 'vidu', [instruction('主体参考', ['a', 'b'], '演员')])
    doc = (await runtime.client.get(runtime.url)).json()['data']['document']
    video = doc['cards'][-1]
    video['prompt'] = {'segments': [{'id': 'body', 'kind': 'text', 'text': '继续动作'}]}
    if change == 'new-card':
        from copy import deepcopy
        video = deepcopy(video)
        video['id'] = 'new-video'
        doc['cards'].append(video)
        new_edges = [{**edge, 'id': 'new-' + edge['id'], 'target_card': video['id']} for edge in doc['edges']]
        doc['edges'].extend(new_edges)
        doc['input_order'][video['id']] = {
            port: ['new-' + edge_id for edge_id in edge_ids] for port, edge_ids in doc['input_order']['v'].items()
        }
    elif change == 'model-switch':
        async with runtime.sessions.begin() as db:
            db.add(Model(id='alternate-video', name='viduq2-pro-alternate', category='video', provider_id=runtime.provider_id))
        video['model_id'] = 'alternate-video'
    elif change == 'partial-instruction':
        video['prompt']['segments'].append(instruction('尾帧参考', []))
    binding = video['input_bindings'][1]
    binding.update(input_port='first_frame', subject_name=None)
    if change != 'reuse-id':
        binding['id'] = 'new-first-frame'

    response = await runtime.client.put(runtime.url, json={'request_id': change, 'expected_revision': 2, 'document': doc})
    assert response.status_code == 200, response.text
    persisted = (await runtime.client.get(runtime.url)).json()['data']['document']
    assert [binding['input_port'] for binding in persisted['cards'][-1]['input_bindings']] == ['subject_image', 'first_frame']
    preview = (await runtime.client.post(runtime.url + '/precheck', json={'card_id': video['id']})).json()['data']
    assert preview['input']['video_media']['frames']['first'] is None
    assert preview['input']['video_media']['subjects'][0]['name'] == '演员'
    assert any(issue['code'] == 'VIDEO_REFERENCE_COMBINATION_OMITTED' for issue in preview['diagnostics'])
    assert preview['can_run'] is (change != 'partial-instruction')


@pytest.mark.asyncio
async def test_vidu_tail_candidate_requires_a_first_frame_when_adopted(runtime, image_storage):
    await setup_video(runtime, 'vidu', [instruction('首帧参考', ['a'])])
    doc = (await runtime.client.get(runtime.url)).json()['data']['document']
    video = doc['cards'][-1]
    first, = video['input_bindings']
    last = {'id': 'tail', 'input_port': 'last_frame',
            'source': {**first['source'], 'card_id': 'b'}}
    video['prompt'] = {'segments': [{'id': 'body', 'kind': 'text', 'text': '继续动作'}]}
    video['input_bindings'] = [last]
    rejected = await runtime.client.put(runtime.url, json={'request_id': 'tail-only', 'expected_revision': 2, 'document': doc})
    assert rejected.status_code == 422, rejected.text
    assert rejected.json()['detail']['code'] == 'FIRST_FRAME_REQUIRED'

    video['input_bindings'] = [first, last]
    saved = await runtime.client.put(runtime.url, json={'request_id': 'first-and-tail', 'expected_revision': 2, 'document': doc})
    assert saved.status_code == 200, saved.text
    video['input_bindings'] = [last]
    saved = await runtime.client.put(runtime.url, json={'request_id': 'remove-first', 'expected_revision': 3, 'document': doc})
    assert saved.status_code == 200, saved.text
    preview = (await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'v'})).json()['data']
    assert not preview['can_run']
    issue = next(issue for issue in preview['diagnostics'] if issue['code'] == 'FIRST_FRAME_REQUIRED')
    assert issue['target']['path'] == ['input_bindings', 'tail']


@pytest.mark.asyncio
async def test_saved_video_bindings_alone_are_actual_ordered_frame_inputs(runtime, image_storage):
    initial, _ = await setup_video(runtime)
    doc = (await runtime.client.get(runtime.url)).json()['data']['document']
    video = doc['cards'][-1]
    sources = {binding['source']['card_id']: binding['source'] for binding in video['input_bindings']}
    video['prompt'] = {'segments': [{'kind': 'text', 'id': 'body', 'text': 'Keep original motion.'}]}
    video['input_bindings'] = [
        {'id': 'key-b', 'source': sources['b'], 'input_port': 'key_frame'},
        {'id': 'key-a', 'source': sources['a'], 'input_port': 'key_frame'},
        {'id': 'first-a', 'source': sources['a'], 'input_port': 'first_frame'},
    ]
    saved = await runtime.client.put(runtime.url, json={'request_id': 'binding-frames', 'expected_revision': 2, 'document': doc})
    assert saved.status_code == 200, saved.text
    preview = (await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'v'})).json()['data']
    assert preview['can_run'], preview
    frames = preview['input']['video_media']['frames']
    assert frames['first']['file_id'] == doc['cards'][0]['file_id']
    assert [item['file_id'] for item in frames['keys']] == [doc['cards'][1]['file_id'], doc['cards'][0]['file_id']]
    await runtime.client.post(runtime.url + f"/runs/{initial['run_id']}/cancel")
    preview = (await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'v'})).json()['data']
    accepted = await runtime.client.post(runtime.url + '/runs', json={'request_id': 'canonical-run', 'preview_token': preview['preview_token']})
    assert accepted.status_code == 200, accepted.text
    # Editing after acceptance must not change the actual provider request.
    video['input_bindings'] = []
    await runtime.client.put(runtime.url, json={'request_id': 'after-accept', 'expected_revision': 3, 'document': doc})
    requests = []
    def provider(request):
        requests.append(json.loads(request.content))
        return httpx.Response(200, json={'id': 'canonical-video'})
    from app.task_worker import TaskWorker
    async with httpx.AsyncClient(transport=httpx.MockTransport(provider)) as client:
        worker = TaskWorker(runtime.sessions, client=client)
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())
        worker.text_pool.shutdown(wait=False)
    assert [item.get('role') for item in requests[0]['content']] == [None, 'first_frame', 'key_frame', 'key_frame']
    assert requests[0]['content'][0] == {'type': 'text', 'text': 'Keep original motion.'}
    assert [item['image_url']['url'] for item in requests[0]['content'][1:]] == [
        'data:image/png;base64,' + base64.b64encode(value).decode() for value in (b'first-image', b'last-image', b'first-image')]


@pytest.mark.asyncio
async def test_subject_binding_requires_explicit_group_and_preserves_video_usage(runtime, image_storage):
    await setup_video(runtime, 'vidu', [instruction('主体参考', ['a'], '演员')])
    doc = (await runtime.client.get(runtime.url)).json()['data']['document']
    video = doc['cards'][-1]
    video['prompt'] = {'segments': []}
    video['input_bindings'] = [{'id': 'video-subject', 'source': {'canvas_id': runtime.canvas_id, 'card_id': 'clip', 'port_id': 'video', 'position': 0},
        'input_port': 'subject_video', 'subject_name': '演员'}]
    saved = await runtime.client.put(runtime.url, json={'request_id': 'binding-subject', 'expected_revision': 2, 'document': doc})
    assert saved.status_code == 200, saved.text
    preview = (await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'v'})).json()['data']
    assert preview['can_run'], preview
    assert preview['input']['video_media']['subjects'] == [{'name': '演员', 'media': [{'file_id': doc['cards'][2]['file_id'], 'media_kind': 'video', 'ordinal': 0}]}]
    video['input_bindings'][0]['subject_name'] = ''
    saved = await runtime.client.put(runtime.url, json={'request_id': 'missing-group', 'expected_revision': 3, 'document': doc})
    assert saved.status_code == 200, saved.text
    preview = (await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'v'})).json()['data']
    assert not preview['can_run']
    assert any(item['code'] == 'SUBJECT_NAME_REQUIRED' and item['target']['path'] == ['input_bindings', 'video-subject'] for item in preview['diagnostics'])


@pytest.mark.asyncio
async def test_duplicate_frames_only_block_when_the_selected_route_keeps_them(runtime, image_storage):
    await setup_video(runtime, 'vidu', [instruction('主体参考', ['a'], '演员')])
    doc = (await runtime.client.get(runtime.url)).json()['data']['document']
    video = doc['cards'][-1]
    video['prompt'] = {'segments': []}
    image = {'canvas_id': runtime.canvas_id, 'card_id': 'a', 'port_id': 'image', 'position': 0}
    video['input_bindings'] = [{'id': 'first', 'source': image, 'input_port': 'first_frame'},
        {'id': 'duplicate', 'source': image, 'input_port': 'first_frame'},
        {'id': 'subject', 'source': image, 'input_port': 'subject_image', 'subject_name': '演员'}]
    video['model_id'] = None
    saved = await runtime.client.put(runtime.url, json={'request_id': 'duplicate-bindings', 'expected_revision': 2, 'document': doc})
    assert saved.status_code == 200, saved.text
    video['model_id'] = runtime.model_id
    selected = await runtime.client.put(runtime.url, json={'request_id': 'select-video', 'expected_revision': 3, 'document': doc})
    assert selected.status_code == 200, selected.text
    preview = (await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'v'})).json()['data']
    assert preview['can_run'], preview
    assert [
        item['target']['path'] for item in preview['diagnostics']
        if item['code'] == 'VIDEO_REFERENCE_COMBINATION_OMITTED'
    ] == [['input_bindings', 'first'], ['input_bindings', 'duplicate']]

    video['input_bindings'].pop()
    saved = await runtime.client.put(runtime.url, json={'request_id': 'keep-duplicate-frames', 'expected_revision': 4, 'document': doc})
    assert saved.status_code == 200, saved.text
    preview = (await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'v'})).json()['data']
    assert not preview['can_run'], preview
    assert preview['diagnostics'] == [
        {'code': 'FRAME_COUNT_EXCEEDED', 'message': '首尾帧各至多一项', 'severity': 'error',
         'target': {'card_id': 'v', 'segment_id': 'duplicate', 'path': ['input_bindings', 'duplicate']}, 'blocks': ['run']},
    ]


@pytest.mark.asyncio
async def test_subject_usage_is_saved_on_binding_and_binding_name_is_authoritative(runtime, image_storage):
    await setup_video(runtime, 'vidu', [instruction('主体参考', ['a'], '演员')])
    doc = (await runtime.client.get(runtime.url)).json()['data']['document']
    video = doc['cards'][-1]
    assert video['input_bindings'][0]['subject_name'] == '演员'
    video['input_bindings'][0]['subject_name'] = '替身'
    saved = await runtime.client.put(runtime.url, json={'request_id': 'group-binding', 'expected_revision': 2, 'document': doc})
    assert saved.status_code == 200, saved.text
    compiled = (await runtime.client.get(runtime.url + '/cards/v/compile')).json()['data']
    assert [subject['name'] for subject in compiled['video_media']['subjects']] == ['替身']
    video['prompt']['segments'][0]['parameters']['name'] = ''
    saved = await runtime.client.put(runtime.url, json={'request_id': 'legacy-empty-name', 'expected_revision': 3, 'document': doc})
    assert saved.status_code == 200, saved.text
    compiled = (await runtime.client.get(runtime.url + '/cards/v/compile')).json()['data']
    assert compiled['can_run'], 'canonical group remains valid without a second name in prompt parameters'
    video['input_bindings'][0]['subject_name'] = ''
    saved = await runtime.client.put(runtime.url, json={'request_id': 'clear-group-binding', 'expected_revision': 4, 'document': doc})
    assert saved.status_code == 200, saved.text
    compiled = (await runtime.client.get(runtime.url + '/cards/v/compile')).json()['data']
    assert not compiled['can_run'], 'legacy instruction name cannot replace a cleared canonical group'


@pytest.mark.asyncio
async def test_video_binding_cannot_implicitly_convert_clip_to_frame(runtime, image_storage):
    await setup_video(runtime, 'vidu', [instruction('主体参考', ['a'], '演员')])
    doc = (await runtime.client.get(runtime.url)).json()['data']['document']
    video = doc['cards'][-1]
    video['prompt'] = {'segments': []}
    video['input_bindings'] = [{'id': 'clip-as-frame', 'source': {'canvas_id': runtime.canvas_id, 'card_id': 'clip', 'port_id': 'video', 'position': 0}, 'input_port': 'first_frame'}]
    saved = await runtime.client.put(runtime.url, json={'request_id': 'no-conversion', 'expected_revision': 2, 'document': doc})
    assert saved.status_code == 200, saved.text
    preview = (await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'v'})).json()['data']
    assert not preview['can_run']
    assert any(item['code'] == 'INPUT_BINDING_TYPE' and item['target']['path'] == ['input_bindings', 'clip-as-frame'] for item in preview['diagnostics'])


@pytest.mark.asyncio
async def test_body_reference_to_adopted_frame_does_not_change_its_video_purpose(runtime, image_storage):
    await setup_video(runtime)
    doc = (await runtime.client.get(runtime.url)).json()['data']['document']
    video = doc['cards'][-1]
    first = next(binding for binding in video['input_bindings'] if binding['input_port'] == 'first_frame')
    video['input_bindings'] = [first]
    video['prompt'] = {'segments': [{'id': 'frame-in-body', 'kind': 'reference', 'binding_id': first['id']}]}
    saved = await runtime.client.put(runtime.url, json={'request_id': 'body-frame', 'expected_revision': 2, 'document': doc})
    assert saved.status_code == 200, saved.text
    compiled = (await runtime.client.get(runtime.url + '/cards/v/compile')).json()['data']
    assert compiled['can_run'], compiled
    assert compiled['video_media']['subjects'] == []
    assert compiled['video_media']['frames']['first']['file_id'] == doc['cards'][0]['file_id']


def test_repeated_key_frames_keep_each_binding_position():
    doc = document([instruction('关键帧参考', ['a', 'b'])])
    bindings = doc.cards[-1].input_bindings
    bindings.insert(1, bindings[0].model_copy(update={'id': 'repeat-a'}))
    compiled = compile_card(doc, 'v')
    assert [(item.file_id, item.ordinal) for item in compiled.video_media.frames.keys] == [('a', 0), ('a', 1), ('b', 2)]
    assert [item.file_id for item in compiled.media] == ['b', 'a']
    assert compiled.diagnostics == []


def test_missing_subject_output_keeps_candidate_token_and_full_diagnostic():
    doc = document([instruction('主体参考', ['b', 'a', 'unused'], '演员')])
    card = doc.cards[-1]
    missing = next(binding for binding in card.input_bindings if binding.source.card_id == 'a')
    missing.source.position = 1
    doc.input_order['v']['subject_image'] = ['unused', 'a', 'b']
    compiled = compile_card(doc, 'v')
    assert [(item.token, item.media_position) for item in compiled.mapping] == [('@图片1', 1), ('@图片4', 2)]
    assert [(item.file_id, item.ordinal) for item in compiled.video_media.subjects[0].media] == [('b', 0), ('unused', 1)]
    assert [item.model_dump() for item in compiled.diagnostics] == [
        {'code': 'OUTPUT_MISSING', 'message': '引用的来源位置暂无实际输出', 'severity': 'error',
         'target': {'card_id': 'v', 'segment_id': 'a主体参考', 'path': ['prompt', 'segments', '主体参考', 'references', 'a主体参考']}, 'blocks': ['run']}]
    assert not compiled.can_run


@pytest.mark.asyncio
async def test_mixed_subject_media_keeps_image_mapping_and_dto_ordinals(runtime, image_storage):
    await setup_video(runtime, 'vidu', [instruction('主体参考', ['a', 'b'], '演员')], named=True)
    doc = (await runtime.client.get(runtime.url)).json()['data']['document']
    video = next(card for card in doc['cards'] if card['id'] == 'v')
    old = {binding['source']['card_id']: binding for binding in video['input_bindings']}
    video['input_bindings'] = [old['a'], {'id': 'clip-subject', 'input_port': 'subject_video', 'subject_name': '演员',
        'source': {'canvas_id': runtime.canvas_id, 'card_id': 'clip', 'port_id': 'video', 'position': 0}}, old['b']]
    video['prompt'] = {'segments': [{'id': 'body', 'kind': 'reference', 'binding_id': old['b']['id']}]}
    saved = await runtime.client.put(runtime.url, json={'request_id': 'mixed-subject', 'expected_revision': 2, 'document': doc})
    assert saved.status_code == 200, saved.text
    compiled = (await runtime.client.get(runtime.url + '/cards/v/compile')).json()['data']
    files = {card['id']: card['image_binding']['file_id'] if 'image_binding' in card else card.get('file_id') for card in doc['cards']}
    assert [(item['file_id'], item['ordinal']) for item in compiled['video_media']['subjects'][0]['media']] == [
        (files['a'], 0), (files['clip'], 1), (files['b'], 2)]
    mappings = compiled['mapping']
    assert [(item['token'], item['media_position']) for item in mappings if 'token' in item] == [('@图片1', 1), ('@图片2', 2), ('@视频1', 3)]
    assert [(item['media_position'], item['purpose_position']) for item in mappings if 'object_id' in item] == [(1, 2), (2, 1)]
    assert compiled['text'] == '@演员\n人物·小雪侧面 = @演员 图片 2（侧面）\n人物·小雪正面 = @演员 图片 1（正面）'
    assert compiled['diagnostics'] == []

    video['input_bindings'][0]['input_port'] = 'subject_video'
    saved = await runtime.client.put(runtime.url, json={'request_id': 'wrong-purpose', 'expected_revision': 3, 'document': doc})
    assert saved.status_code == 200, saved.text
    invalid = (await runtime.client.get(runtime.url + '/cards/v/compile')).json()['data']
    assert [(item['input_port'], item['purpose_position']) for item in invalid['mapping'] if 'object_id' in item] == [('subject_image', 1), ('subject_video', 1)]
    assert invalid['diagnostics'] == [{'code': 'INPUT_BINDING_TYPE', 'message': '输入用途与来源类型不匹配，不提供隐式转换',
        'severity': 'error', 'target': {'card_id': 'v', 'segment_id': old['a']['id'], 'path': ['input_bindings', old['a']['id']]}, 'blocks': ['run']}]
    assert not invalid['can_run']


def test_automatic_subject_limit_keeps_body_fallback_diagnostic_order():
    doc = document([ref('a', 'body'), instruction('主体参考', ['a'], '甲'), instruction('主体参考', ['a'], '乙', 'second')])
    cap = CanvasModelCapability(model_id='m', modality='video', input_ports=['subject_image'], ratios=['16:9'], max_subjects=0)
    compiled = compile_card(doc, 'v', capability=cap)
    assert compiled.text == '@media1'
    assert [item.model_dump() for item in compiled.diagnostics] == [
        {'code': 'SUBJECT_LIMIT_EXCEEDED', 'message': '主体参考数量超出模型限制', 'severity': 'error',
         'target': {'card_id': 'v', 'segment_id': segment, 'path': ['prompt', 'segments', segment]}, 'blocks': ['run']}
        for segment in ['主体参考', '主体参考second', 'abody']]
    assert not compiled.can_run


@pytest.fixture
def subject_image_bytes():
    return base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=')


@pytest.mark.asyncio
@pytest.mark.parametrize(('image_count', 'outcome'), [(0, 'accepted'), (4, 'success'), (8, 'accepted'), (8, 'rejected'), (1, 'unknown')])
async def test_kling_omni_worker_sends_bound_character_image(runtime, image_storage, subject_image_bytes, image_count, outcome):
    from hashlib import sha256
    from app.api.v1.routes.studio.files import router
    from app.task_worker import TaskWorker
    runtime.app.include_router(router, prefix='/files')
    uploaded = await runtime.client.post('/files/upload', files={'file': ('wukong.png', subject_image_bytes, 'image/png')},
        data={'project_id': runtime.project_id, 'usage_kind': 'canvas_upload', 'source_ref': runtime.canvas_id})
    assert uploaded.status_code == 201, uploaded.text
    file_id = uploaded.json()['data']['id']
    async with runtime.sessions.begin() as db:
        model = await db.get(Model, runtime.model_id)
        model.category, model.name, model.params = 'video', 'kling-3.0', {}
        provider = await db.get(Provider, runtime.provider_id)
        provider.provider_key = 'kling'
        provider.base_url = 'https://provider.test'
        if outcome == 'success':
            provider.base_url = 'https://api-beijing.klingai.com/v1'
            provider.api_key, provider.api_secret = 'test-access-key', 'offline-test-signing-key-only-32-bytes'
    resolution = '2k' if outcome == 'rejected' else '720p'
    doc = runtime.document
    source = {'canvas_id': runtime.canvas_id, 'card_id': 'wukong', 'port_id': 'image', 'position': 0}
    doc.update(cards=[{'id': 'wukong', 'type': 'reference.character', 'name': '孙悟空', 'object_id': 'wukong',
        'image_binding': {'file_id': file_id}}, {'id': 's02', 'type': 'model.video', 'model_id': runtime.model_id,
        'config': {'ratio': '16:9', 'seconds': 6, 'resolution': resolution}, 'prompt': {'segments': [{'id': 'p', 'kind': 'text', 'text': '孙悟空挥棒。'}]},
        'input_bindings': [{'id': 'character', 'input_port': 'subject_image', 'source': source, 'subject_name': '孙悟空'}]}],
        edges=[{'id': 'use', 'source_card': 'wukong', 'source_port': 'image', 'target_card': 's02', 'target_port': 'subject_image'}],
        input_order={'s02': {'subject_image': ['use']}})
    if outcome == 'accepted' and image_count:
        doc['cards'][1]['config']['audio'] = False
    if outcome == 'success':
        doc['cards'][1]['config']['audio'] = True
        doc['cards'][1]['input_bindings'] = []
        doc['cards'][1]['prompt']['segments'][0]['text'] = '孙悟空挥棒'
    for index in range(1, image_count):
        card_id = f'other-{index}'
        doc['cards'].append({**doc['cards'][0], 'id': card_id, 'name': card_id, 'object_id': card_id,
                             'image_binding': {'file_id': file_id}})
        doc['cards'][1]['input_bindings'].append({'id': card_id, 'input_port': 'subject_image',
            'source': {**source, 'card_id': card_id}, 'subject_name': card_id})
        doc['edges'].append({**doc['edges'][0], 'id': card_id, 'source_card': card_id})
        doc['input_order']['s02']['subject_image'].append(card_id)
    if image_count == 0:
        doc['cards'][0].pop('image_binding')
    response = await runtime.client.put(runtime.url, json={'expected_revision': 1, 'request_id': 's02', 'document': reference_image_sources(doc)})
    assert response.status_code == 200, response.text
    async with runtime.sessions.begin() as db:
        model = await db.get(Model, runtime.model_id)
        model.capability_profile = {'video_modes': {'subject_reference': {'supported': True, 'reference_kinds': []}}}
    missing = (await runtime.client.post(runtime.url + '/precheck', json={'card_id': 's02'})).json()['data']
    assert missing['can_run'], missing['diagnostics']
    if image_count:
        assert len(missing['input']['video_media']['subjects']) == image_count
        assert len([d for d in missing['diagnostics'] if d['code'] == 'VIDEO_REFERENCE_DECLARATION_MISMATCH']) == image_count
    else:
        assert not missing['input']['video_media']['subjects']
        assert len([d for d in missing['diagnostics'] if d['code'] == 'SUBJECT_IMAGE_SKIPPED']) == 1
    enabled = await runtime.client.post('/canvases/models/' + runtime.model_id + '/subject-images')
    assert enabled.status_code == 200, enabled.text
    if outcome == 'success':
        async with runtime.sessions.begin() as db:
            model = await db.get(Model, runtime.model_id)
            model.capability_profile = {'video_modes': {'subject_reference': {
                'supported': True, 'reference_kinds': ['image'], 'duration_by_resolution': {
                    '720p': {'min_seconds': 5, 'max_seconds': 15},
                    '1080p': {'min_seconds': 5, 'max_seconds': 15},
                },
            }}}
    preview = (await runtime.client.post(runtime.url + '/precheck', json={'card_id': 's02'})).json()['data']
    assert preview['can_run'], preview['diagnostics']
    if image_count:
        assert not any(d['code'] == 'SUBJECT_IMAGE_SKIPPED' for d in preview['diagnostics']), preview['diagnostics']
        assert preview['model']['params']['audio'] is (outcome != 'accepted')
    if image_count == 0:
        assert any(d['code'] == 'SUBJECT_IMAGE_SKIPPED' and '图片不可用' in d['message'] for d in preview['diagnostics'])
    if image_count > 7:
        warning, = [d for d in preview['diagnostics'] if d['code'] == 'SUBJECT_IMAGE_COUNT_WARNING']
        assert '8' in warning['message'] and '7' in warning['message'] and not warning['blocks']
    if image_count:
        assert preview['model']['params']['resolution'] == resolution
    if outcome == 'rejected':
        assert any(d['code'] == 'VIDEO_PARAMETER_DECLARATION_MISMATCH' and not d['blocks']
                   for d in preview['diagnostics'])
    accepted = await runtime.client.post(runtime.url + '/runs', json={'preview_token': preview['preview_token'], 'request_id': 's02-run'})
    assert accepted.status_code == 200, accepted.text
    if outcome == 'success':
        video = doc['cards'][1]
        video['prompt']['segments'][0]['text'] = '天空放晴'
        video['excluded_subject_card_ids'] = ['wukong']
        changed = await runtime.client.put(runtime.url, json={'expected_revision': 2, 'request_id': 'edit-after-submit', 'document': doc})
        assert changed.status_code == 200, changed.text
        current = (await runtime.client.post(runtime.url + '/precheck', json={'card_id': 's02'})).json()['data']
        assert all(group['name'] != '孙悟空' for group in current['input']['video_media']['subjects'])
    calls = []
    def capture(request):
        calls.append(request)
        if outcome == 'rejected':
            return httpx.Response(400, json={'message': '最多接收 7 张参考图片'})
        if outcome == 'unknown':
            return httpx.Response(200, json={'code': 0, 'data': {'id': ' '}})
        return httpx.Response(200, json={'code': 0, 'data': {'id': 'mock-omni-id'}})
    async with httpx.AsyncClient(transport=httpx.MockTransport(capture)) as client:
        worker = TaskWorker(runtime.sessions, client=client)
        try:
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
        finally:
            worker.text_pool.shutdown(wait=False)
    request, = calls
    if image_count == 0:
        assert request.method == 'POST' and request.url.path.endswith('/text-to-video/kling-3.0')
        assert 'image_list' not in json.loads(request.content)
        return
    assert request.method == 'POST' and request.url.path == '/omni-video/kling-3.0-omni'
    if outcome == 'success':
        assert request.headers['Authorization'] == 'Bearer test-access-key'
    body = json.loads(request.content)
    assert body['settings']['resolution'] == resolution
    assert body['settings']['duration'] == 6
    assert body['settings']['aspect_ratio'] == '16:9'
    assert body['settings']['multi_shot'] is False
    assert body['settings'].get('audio') == ('off' if outcome == 'accepted' else 'native')
    prompt, *images = body['contents']
    assert prompt['type'] == 'prompt' and '孙悟空挥棒' in prompt['text']
    assert len(images) == image_count
    assert [item['id'] for item in images] == [f'image_{i}' for i in range(1, image_count + 1)]
    for item in images:
        assert item['type'] == 'refer_image'
        assert f"@{item['id']}" in prompt['text']
        assert sha256(base64.b64decode(item['url'].split(',', 1)[-1], validate=True)).digest() == sha256(subject_image_bytes).digest()
    history = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
    node = history['runs'][-1]['nodes'][0]
    if outcome == 'rejected':
        assert node['status'] == 'failed' and '最多接收 7 张参考图片' in node['error_message']
        return
    if outcome == 'unknown':
        assert node['stage'] == 'submission_unknown', node
        return
    assert node['provider_receipt']['images'][0] == {'ordinal': 1, 'file_id': file_id, 'sha256': sha256(subject_image_bytes).hexdigest()}
    queries = []
    def observe(request):
        queries.append(request)
        if request.url.host == 'media.test':
            return httpx.Response(200, content=b'video-from-omni', headers={'Content-Type': 'video/mp4'})
        if outcome == 'success':
            return httpx.Response(200, json={'code': 0, 'data': [{'id': 'other', 'status': 'failed'}, {'id': 'mock-omni-id', 'status': 'succeeded', 'outputs': [{'type': 'video', 'url': 'https://media.test/omni.mp4'}]}]})

        return httpx.Response(200, json={'code': 0, 'data': [{'id': 'mock-omni-id', 'status': 'failed', 'message': '参考素材数量超出限制'}]})
    async with httpx.AsyncClient(transport=httpx.MockTransport(observe)) as client:
        worker = TaskWorker(runtime.sessions, client=client)
        try:
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
        finally:
            worker.text_pool.shutdown(wait=False)
    assert [(q.method, q.url.path, q.url.params['task_ids']) for q in queries if q.url.host != 'media.test'] == [('GET', '/tasks', 'mock-omni-id')]
    node = (await runtime.client.get(runtime.url + '/runtime')).json()['data']['runs'][-1]['nodes'][0]
    if outcome == 'success':
        assert node['status'] == 'succeeded' and not node['current_output_updated'] and len(node['outputs']) == 1
    else:
        assert node['status'] == 'failed' and '参考素材数量超出限制' in node['error_message']


@pytest.mark.asyncio
async def test_connected_character_names_resolve_by_identity_in_precheck(runtime, image_storage):
    await setup_video(runtime, 'vidu', [{'id': 'body', 'kind': 'text', 'text': '起身'}], named=True, side_object_id='second')
    doc = (await runtime.client.get(runtime.url)).json()['data']['document']
    roles = [card for card in doc['cards'] if card['type'] == 'reference.character']
    video = next(card for card in doc['cards'] if card['id'] == 'v')
    roles[0]['name'] = '孙悟空'
    roles[1].update(name='孙悟空', angle='正面')
    video['prompt']['segments'][0]['text'] = '孙悟空挥棒'
    revision = 2
    async def preview():
        nonlocal revision
        saved = await runtime.client.put(runtime.url, json={'expected_revision': revision, 'request_id': f'edit-{revision}', 'document': doc})
        assert saved.status_code == 200, saved.text
        revision += 1
        return (await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'v'})).json()['data']
    ambiguous = await preview()
    assert not ambiguous['input']['video_media']['subjects']
    assert any(d['code'] == 'SUBJECT_IMAGE_AMBIGUOUS' for d in ambiguous['diagnostics'])
    video['excluded_subject_card_ids'] = ['b']
    assert (await preview())['input']['automatic_subject_images'] == {'a': '孙悟空'}
    video['input_bindings'] = [{'id': 'manual-b', 'source': {'canvas_id': runtime.canvas_id, 'card_id': 'b', 'port_id': 'image', 'position': 0},
                                'input_port': 'subject_image', 'subject_name': '孙悟空'}]
    chosen = await preview()
    assert chosen['can_run'] and not chosen['input'].get('automatic_subject_images')
    assert [r['file_id'] for r in chosen['input']['video_media']['subjects'][0]['media']] == [roles[1]['image_binding']['file_id']]
    video['input_bindings'] = []
    video['excluded_subject_card_ids'] = []
    roles[1]['name'] = '悟空'
    assert (await preview())['input']['automatic_subject_images'] == {'a': '孙悟空'}
    video['prompt']['segments'][0]['text'] += '，悟空上前'
    assert (await preview())['input']['automatic_subject_images'] == {'a': '孙悟空', 'b': '悟空'}
    video['prompt']['segments'][0]['text'] = '山间风起'
    assert not (await preview())['input']['video_media']['subjects']


@pytest.mark.asyncio
@pytest.mark.parametrize('explicit_subject', [False, True])
async def test_vidu_ordinary_reference_precheck(runtime, image_storage, subject_image_bytes, explicit_subject):
    from app.api.v1.routes.studio.files import router
    runtime.app.include_router(router, prefix='/files')
    response = await runtime.client.post('/files/upload', files={'file': ('role.png', subject_image_bytes, 'image/png')},
        data={'project_id': runtime.project_id, 'usage_kind': 'canvas_upload', 'source_ref': runtime.canvas_id})
    file_id = response.json()['data']['id']
    async with runtime.sessions.begin() as db:
        model = await db.get(Model, runtime.model_id)
        model.category, model.name = 'video', 'viduq3-drama'
        (await db.get(Provider, runtime.provider_id)).provider_key = 'vidu'
    source = {'canvas_id': runtime.canvas_id, 'card_id': 'role', 'port_id': 'image', 'position': 0}
    bindings = [{'id': 'ordinary', 'source': source, 'input_port': 'reference_image'}]
    if explicit_subject:
        bindings.append({'id': 'named', 'source': source, 'input_port': 'subject_image', 'subject_name': '孙悟空'})
    doc = runtime.document
    doc.update(cards=[{'id': 'role', 'type': 'reference.character', 'name': '孙悟空', 'object_id': 'role',
                       'image_binding': {'file_id': file_id}},
                      {'id': 'video', 'type': 'model.video', 'model_id': runtime.model_id, 'config': {'ratio': '16:9'},
                       'prompt': {'segments': [{'id': 'p', 'kind': 'text', 'text': '孙悟空挥棒'}]}, 'input_bindings': bindings}],
               edges=[{'id': 'edge', 'source_card': 'role', 'source_port': 'image', 'target_card': 'video', 'target_port': 'reference_image'}],
               input_order={'video': {'reference_image': ['edge']}})
    second = {**doc['cards'][0], 'id': 'second-role', 'name': '光之巨人', 'object_id': 'giant', 'image_binding': {'file_id': file_id}}
    doc['cards'].append(second)
    doc['edges'].append({'id': 'giant-edge', 'source_card': second['id'], 'source_port': 'image',
                         'target_card': 'video', 'target_port': 'subject_image'})
    doc['input_order']['video']['subject_image'] = ['giant-edge']
    doc['cards'][1]['prompt']['segments'][0]['text'] = '孙悟空挥棒，光之巨人入画'
    saved = await runtime.client.put(runtime.url, json={'expected_revision': 1, 'request_id': 'vidu-ordinary', 'document': reference_image_sources(doc)})
    assert saved.status_code == 200, saved.text
    preview = (await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'video'})).json()['data']
    assert preview['can_run'], preview['diagnostics']
    assert not preview['input']['video_media']['subjects']
    assert [r['file_id'] for r in preview['input']['video_media']['reference_images']] == [file_id]
    assert any(d['code'] == 'VIDEO_REFERENCE_COMBINATION_OMITTED' for d in preview['diagnostics']) is explicit_subject


def test_vidu_ordinary_image_numbers_follow_adoption_order():
    doc = document([]).model_dump(mode='json')
    card = doc['cards'][-1]
    card['input_bindings'] = [{'id': name, 'input_port': 'reference_image', 'source': ref(name)['source']}
                              for name in ('a', 'b')]
    card['prompt']['segments'] = [{**ref(name), 'binding_id': name} for name in ('b', 'a')]
    compiled = compile_card(CanvasDocument.model_validate(doc), 'v')
    assert compiled.can_run
    assert [ref.file_id for ref in compiled.video_media.reference_images] == ['a', 'b']
    assert compiled.text == '[@2][@1]'


@pytest.mark.asyncio
@pytest.mark.parametrize('only_instruction', [False, True])
async def test_unmapped_subject_is_confirmed_and_restored_on_compatible_model(runtime, image_storage, subject_image_bytes, only_instruction):
    from app.api.v1.routes.studio.files import router
    from app.task_worker import TaskWorker

    runtime.app.include_router(router, prefix='/files')
    uploaded = await runtime.client.post('/files/upload', files={'file': ('reference.png', subject_image_bytes, 'image/png')},
        data={'project_id': runtime.project_id, 'usage_kind': 'canvas_upload', 'source_ref': runtime.canvas_id})
    assert uploaded.status_code == 201, uploaded.text
    image = uploaded.json()['data']['id']
    async with runtime.sessions.begin() as db:
        omni = await db.get(Model, runtime.model_id)
        omni.category, omni.name = 'video', 'kling-3.0'
        (await db.get(Provider, runtime.provider_id)).provider_key = 'kling'
        db.add(Model(id='turbo', name='kling-3.0-turbo', category='video', provider_id=runtime.provider_id))
    doc = runtime.document
    source = {'canvas_id': runtime.canvas_id, 'card_id': 'reference', 'port_id': 'image', 'position': 0}
    doc.update(cards=[{'id': 'reference', 'type': 'content.image', 'file_id': image},
                      {'id': 'video', 'type': 'model.video', 'model_id': runtime.model_id,
                       'config': {'ratio': '16:9', 'seconds': 5},
                       'prompt': {'segments': [
                           {'id': 'name', 'kind': 'reference', 'source': source, 'binding_id': 'person'},
                           {'id': 'action', 'kind': 'text', 'text': '回头'},
                           {'id': 'instruction', 'kind': 'instruction', 'command': '主体参考', 'parameters': {'name': '沈雁秋'},
                            'references': [{'id': 'subject-ref', 'source': source, 'binding_id': 'person', 'kind': 'reference'}]},
                       ]},
                       'input_bindings': [{'id': 'person', 'source': source, 'input_port': 'subject_image', 'subject_name': '沈雁秋'}]}],
               edges=[{'id': 'e', 'source_card': 'reference', 'source_port': 'image', 'target_card': 'video', 'target_port': 'subject_image'}],
               input_order={'video': {'subject_image': ['e']}})
    if only_instruction:
        doc['cards'][-1]['prompt']['segments'] = doc['cards'][-1]['prompt']['segments'][-1:]
    for revision, model_id in enumerate((runtime.model_id, 'turbo'), 1):
        doc['cards'][-1]['model_id'] = model_id
        saved = await runtime.client.put(runtime.url, json={'expected_revision': revision, 'request_id': f'save-{revision}', 'document': doc})
        assert saved.status_code == 200, saved.text
    preview = (await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'video'})).json()['data']
    if only_instruction:
        assert not preview['can_run'] and not preview['preview_token']
        assert any('run' in issue['blocks'] for issue in preview['diagnostics'])
        assert any(issue['code'] == 'VIDEO_REFERENCE_UNAVAILABLE' for issue in preview['diagnostics'])
        return
    assert preview['can_run'], preview['diagnostics']
    warning, = [issue for issue in preview['diagnostics'] if issue['code'] == 'VIDEO_REFERENCE_UNAVAILABLE']
    assert '沈雁秋' in warning['message'] and '主体' in warning['message']
    assert preview['input']['text'] == '沈雁秋回头' and not preview['input']['video_media']['subjects']
    reopened = (await runtime.client.get(runtime.url)).json()['data']['document']
    assert [segment['id'] for segment in reopened['cards'][-1]['prompt']['segments']] == ['name', 'action', 'instruction']
    assert reopened['cards'][-1]['input_bindings'][0]['id'] == 'person'

    requests = []
    def capture(request):
        requests.append(request)
        return httpx.Response(200, json={'code': 0, 'data': {'task_id': 'test-id'}})

    async with httpx.AsyncClient(transport=httpx.MockTransport(capture)) as client:
        worker = TaskWorker(runtime.sessions, client=client)
        try:
            await worker.tick()
            assert not requests
            accepted = await runtime.client.post(runtime.url + '/runs', json={'preview_token': preview['preview_token'], 'request_id': 'run-turbo'})
            assert accepted.status_code == 200, accepted.text
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
        finally:
            worker.text_pool.shutdown(wait=False)
    request, = requests
    assert request.url.path.endswith('/text-to-video/kling-3.0-turbo')
    assert json.loads(request.content)['prompt'] == '沈雁秋回头'
    reopened['cards'][-1]['model_id'] = runtime.model_id
    saved = await runtime.client.put(runtime.url, json={'expected_revision': 3, 'request_id': 'restore-omni', 'document': reopened})
    assert saved.status_code == 200, saved.text
    restored = (await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'video'})).json()['data']
    assert restored['can_run'], restored['diagnostics']
    assert restored['input']['video_media']['subjects'][0]['media'][0]['file_id'] == image
    assert '@沈雁秋' in restored['input']['text']


@pytest.mark.asyncio
@pytest.mark.parametrize(("draft_model", "with_image"), [(None, False), ("kling-3.0", False), ("kling-3.0", True), ("kling-4.0", True)])
async def test_video_edit_draft_can_save_before_selecting_an_edit_model(runtime, image_storage, tmp_path, draft_model, with_image):
    from app.api.v1.routes.studio.files import router
    runtime.app.include_router(router, prefix="/files")
    clip = _kling_test_clip(tmp_path / "clip.mp4", "blue")
    uploaded = await runtime.client.post("/files/upload", files={"file": ("clip.mp4", clip, "video/mp4")},
        data={"project_id": runtime.project_id, "usage_kind": "canvas_upload", "source_ref": runtime.canvas_id})
    assert uploaded.status_code == 201, uploaded.text
    file_id = uploaded.json()["data"]["id"]
    async with runtime.sessions.begin() as db:
        model = await db.get(Model, runtime.model_id)
        model.category, model.name, model.params = "video", draft_model or "kling-3.0", {}
        if draft_model == "kling-4.0":
            model.capability_profile = {"video_modes": {"reference_videos": {"supported": False}}}
        provider = await db.get(Provider, runtime.provider_id)
        provider.provider_key = "kling"
        db.add(Model(id="edit-model", name="kling-4.0", category="video", provider_id=provider.id))

    card = {"id": "v", "type": "model.video", "model_id": runtime.model_id if draft_model else None,
            "prompt": {"segments": [{"id": "p", "kind": "text", "text": "保留镜头运动"}]}}
    doc = {**runtime.document, "cards": [{"id": "clip", "type": "content.video", "file_id": file_id}, card],
           "edges": [{"id": "candidate", "source_card": "clip", "source_port": "video", "target_card": "v", "target_port": "base_video"}],
           "input_order": {"v": {"base_video": ["candidate"]}}}

    async def save(revision, request_id):
        result = await runtime.client.put(runtime.url, json={"request_id": request_id, "expected_revision": revision, "document": doc})
        assert result.status_code == 200, result.text

    async def precheck():
        result = await runtime.client.post(runtime.url + "/precheck", json={"card_id": "v"})
        assert result.status_code == 200, result.text
        return result.json()["data"]

    await save(1, "connect-video")
    source = {"canvas_id": runtime.canvas_id, "card_id": "clip", "port_id": "video", "position": 0}
    binding = {"id": "original", "source": source, "input_port": "base_video"}
    card.update(video_intent="edit", input_bindings=[binding])
    if with_image:
        image = await runtime.client.post("/files/upload", files={"file": ("guide.png", b"reference image", "image/png")},
            data={"project_id": runtime.project_id, "usage_kind": "canvas_upload", "source_ref": runtime.canvas_id})
        assert image.status_code == 201, image.text
        doc["cards"].append({"id": "guide", "type": "content.image", "file_id": image.json()["data"]["id"]})
        doc["edges"].append({"id": "guide", "source_card": "guide", "source_port": "image",
                             "target_card": "v", "target_port": "reference_image"})
        doc["input_order"]["v"]["reference_image"] = ["guide"]
        card["input_bindings"].append({"id": "image", "input_port": "reference_image",
            "source": {**source, "card_id": "guide", "port_id": "image"}})
    await save(2, "adopt-original")
    blocked = await precheck()
    assert not blocked["can_run"] and blocked["preview_token"] is None, blocked
    if draft_model:
        capability_issues = [issue for issue in blocked["diagnostics"]
                             if issue["code"] in {"VIDEO_EDIT_UNSUPPORTED", "VIDEO_MODE_UNSUPPORTED", "UNSUPPORTED_INPUT"}]
        assert [(issue["code"], issue["target"]["path"]) for issue in capability_issues] == [
            ("VIDEO_EDIT_UNSUPPORTED", ["model_id"]),
        ], blocked

    duplicate_card = {**card, "input_bindings": [*card["input_bindings"], {**binding, "id": "another"}]}
    duplicate = {**doc, "cards": [duplicate_card if item["id"] == "v" else item for item in doc["cards"]]}
    rejected = await runtime.client.put(runtime.url, json={"request_id": "two-originals",
        "expected_revision": 3, "document": duplicate})
    assert rejected.status_code == 422 and rejected.json()["detail"]["code"] == "BASE_VIDEO_LIMIT", rejected.text

    card["model_id"] = "edit-model"
    await save(3, "select-edit-model")
    ready = await precheck()
    assert ready["can_run"], ready["diagnostics"]
    assert ready["input"]["video_media"]["base_video"]["file_id"] == file_id
    async with runtime.sessions.begin() as db:
        edit_model = await db.get(Model, "edit-model")
        edit_model.capability_profile = {"video_modes": {"reference_videos": {"supported": False}}}
    stale = await runtime.client.post(runtime.url + "/runs",
        json={"request_id": "edit-after-capability-change", "preview_token": ready["preview_token"]})
    assert stale.status_code == 409, stale.text
    assert stale.json()["detail"]["code"] == "PREVIEW_STALE", stale.text

    async with runtime.sessions.begin() as db:
        edit_model = await db.get(Model, "edit-model")
        edit_model.capability_profile = {}
    ready = await precheck()
    assert ready["can_run"], ready["diagnostics"]
    accepted = await runtime.client.post(runtime.url + "/runs",
        json={"request_id": "edit-video", "preview_token": ready["preview_token"]})
    assert accepted.status_code == 200, accepted.text

    doc["cards"][0]["file_id"] = None
    await save(4, "original-unavailable")
    unavailable = await precheck()
    assert not unavailable["can_run"] and not unavailable["preview_token"], unavailable
    assert any(issue["code"] == "BASE_VIDEO_REQUIRED" for issue in unavailable["diagnostics"]), unavailable

    card["input_bindings"].remove(binding)
    await save(5, "remove-original")
    reopened = (await runtime.client.get(runtime.url)).json()["data"]["document"]
    assert next(item for item in reopened["cards"] if item["id"] == "v").get("video_intent", "generate") == "generate"
    assert any(edge["id"] == "candidate" for edge in reopened["edges"])
    generation = await precheck()
    assert generation["can_run"], generation["diagnostics"]
    assert not generation["input"]["video_media"].get("base_video")


@pytest.mark.asyncio
@pytest.mark.parametrize("model_name", ["kling-4.0", "kling-4.0-flash"])
@pytest.mark.parametrize("edit", [False, True])
async def test_kling_canvas_reference_video_reaches_provider(runtime, image_storage, monkeypatch, model_name, edit, tmp_path):
    from copy import deepcopy
    from app.api.v1.routes.studio.files import router
    from app.task_worker import TaskWorker
    runtime.app.include_router(router, prefix="/files")
    original = _kling_test_clip(tmp_path / "original.mp4", "blue")
    uploaded = await runtime.client.post("/files/upload", files={"file": ("ref.mp4", original, "video/mp4")},
        data={"project_id": runtime.project_id, "usage_kind": "canvas_upload", "source_ref": runtime.canvas_id})
    assert uploaded.status_code == 201, uploaded.text
    file_id = uploaded.json()["data"]["id"]
    async with runtime.sessions.begin() as db:
        model = await db.get(Model, runtime.model_id)
        model.category, model.name, model.params = "video", model_name, {}
        model.capability_profile = {"video_modes": {"edit_video": {"supported": False}}}
        selected = await db.get(Provider, runtime.provider_id)
        selected.provider_key = "kling"
    source = {"canvas_id": runtime.canvas_id, "card_id": "clip", "port_id": "video", "position": 0}
    port = "base_video" if edit else "reference_video"
    doc = runtime.document
    doc["cards"] = [
        {"id": "clip", "type": "content.video", "file_id": file_id},
        {"id": "v", "type": "model.video", "video_intent": "edit" if edit else "generate", "model_id": runtime.model_id,
         "config": {"ratio": "16:9", "seconds": 5, "resolution": "720p"},
         "prompt": {"segments": [{"kind": "text", "id": "prompt", "text": "参考 "},
                                 {"kind": "reference", "id": "mention", "binding_id": "ref", "source": source}]},
         "input_bindings": [{"id": "ref", "source": source, "input_port": port}]},
    ]
    doc["edges"] = [{"id": "clip", "source_card": "clip", "source_port": "video",
                     "target_card": "v", "target_port": port}]
    doc["input_order"] = {"v": {port: ["clip"]}}
    revision = 1
    if edit:
        options = await runtime.client.get("/canvases/model-options", params={"category": "video", "purpose": "edit_video"})
        assert options.status_code == 200, options.text
        assert [entry["id"] for entry in options.json()["data"]["items"]] == [runtime.model_id]
        unbound = {**doc, "cards": list(doc["cards"])}
        unbound["cards"][1] = {**unbound["cards"][1], "prompt": {"segments": [{"kind": "text", "id": "prompt", "text": "编辑视频"}]}, "input_bindings": []}
        retired = {**unbound, "cards": [unbound["cards"][0], {**unbound["cards"][1], "type": "model.video_edit"}]}
        rejected = await runtime.client.put(runtime.url, json={"request_id": "retired-type", "expected_revision": revision, "document": retired})
        assert rejected.status_code == 422, rejected.text
        saved = await runtime.client.put(runtime.url, json={"request_id": "clip-unbound", "expected_revision": 1, "document": unbound})
        assert saved.status_code == 200, saved.text
        revision += 1
        blocked = (await runtime.client.post(runtime.url + "/precheck", json={"card_id": "v"})).json()["data"]
        assert blocked["can_run"] and not blocked["input"]["video_media"].get("base_video"), blocked
        second = await runtime.client.post("/files/upload", files={"file": ("other.mp4", b"other video", "video/mp4")},
            data={"project_id": runtime.project_id, "usage_kind": "canvas_upload", "source_ref": runtime.canvas_id})
        assert second.status_code == 201, second.text
        doc["cards"].append({"id": "other", "type": "content.video", "file_id": second.json()["data"]["id"]})
        doc["edges"].append({"id": "other", "source_card": "other", "source_port": "video",
                             "target_card": "v", "target_port": port})
        doc["input_order"]["v"][port].append("other")
        image = await runtime.client.post("/files/upload", files={"file": ("guide.png", b"reference image", "image/png")},
            data={"project_id": runtime.project_id, "usage_kind": "canvas_upload", "source_ref": runtime.canvas_id})
        assert image.status_code == 201, image.text
        image_source = {**source, "card_id": "guide", "port_id": "image"}
        doc["cards"].append({"id": "guide", "type": "content.image", "file_id": image.json()["data"]["id"]})
        doc["edges"].append({"id": "guide", "source_card": "guide", "source_port": "image",
                             "target_card": "v", "target_port": "reference_image"})
        doc["input_order"]["v"]["reference_image"] = ["guide"]
        doc["cards"][1]["input_bindings"].append({"id": "guide", "source": image_source, "input_port": "reference_image"})
        doc["cards"][1]["prompt"]["segments"][0]["text"] = "编辑 "
        mixed = deepcopy(doc)
        mixed["edges"].append({**doc["edges"][1], "id": "other-reference", "target_port": "reference_video"})
        mixed["input_order"]["v"]["reference_video"] = ["other-reference"]
        mixed["cards"][1]["input_bindings"].append({"id": "mixed", "source": {**source, "card_id": "other"}, "input_port": "reference_video"})
        saved = await runtime.client.put(runtime.url, json={"request_id": "mixed-roles", "expected_revision": revision, "document": mixed})
        assert saved.status_code == 200, saved.text
        revision += 1
        blocked = (await runtime.client.post(runtime.url + "/precheck", json={"card_id": "v"})).json()["data"]
        assert not blocked["can_run"]
        assert any(issue["code"] == "VIDEO_INTENT_INPUT_CONFLICT" for issue in blocked["diagnostics"])

    saved = await runtime.client.put(runtime.url, json={"request_id": "clip-run", "expected_revision": revision, "document": doc})
    assert saved.status_code == 200, saved.text
    preview = (await runtime.client.post(runtime.url + "/precheck", json={"card_id": "v"})).json()["data"]
    assert preview["can_run"], preview
    if edit:
        assert all(issue["code"] != "VIDEO_MODE_DECLARATION_MISMATCH" for issue in preview["diagnostics"]), preview
    accepted = await runtime.client.post(runtime.url + "/runs", json={"request_id": "clip-run", "preview_token": preview["preview_token"]})
    assert accepted.status_code == 200, accepted.text
    signed_url = "https://storage.test/ref.mp4?X-Amz-Expires=3600"
    async def sign(*, key, content_type, membership, authorize, expected_hash):
        assert membership.tenant_id == "default"
        await authorize()
        assert image_storage[key][0] == original and content_type == "video/mp4"
        return signed_url
    monkeypatch.setattr("app.core.storage.prepare_provider_media_url", sign)
    requests = []
    def remote(request):
        requests.append(request)
        if request.method == "POST":
            return httpx.Response(200, json={"code": 0, "data": {"id": "task"}})
        return httpx.Response(200, json={"code": 0, "data": [{"id": "task", "status": "succeeded",
            "outputs": [{"type": "video", "url": "https://media.test/out.mp4"}]}]}) if request.url.host != "media.test" else httpx.Response(200, content=b"generated video", headers={"Content-Type": "video/mp4"})
    async with httpx.AsyncClient(transport=httpx.MockTransport(remote)) as client:
        worker = TaskWorker(runtime.sessions, client=client)
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())
        await asyncio.sleep(0)
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())
        worker.text_pool.shutdown(wait=False)
    assert requests[0].url.path.endswith("/omni-video/" + model_name)
    contents = [{"type": "prompt", "text": "编辑 @video_1" if edit else "参考 @video_1"}]
    if edit:
        contents.append({"type": "refer_image", "id": "image_1", "url": "data:image/png;base64,cmVmZXJlbmNlIGltYWdl"})
    contents.append({"type": "base_video" if edit else "feature_video", "id": "video_1", "url": signed_url})
    assert json.loads(requests[0].content)["contents"] == contents
    assert image_storage["generated/" + accepted.json()["data"]["task_ids"][0] + "/0"][0] == b"generated video"
    assert any(value[0] == original for value in image_storage.values())


@pytest.mark.asyncio
async def test_kling_canvas_adopts_upstream_video_results_only_on_user_choice(runtime, image_storage, monkeypatch, tmp_path):
    from app.task_worker import TaskWorker

    async with runtime.sessions.begin() as db:
        model = await db.get(Model, runtime.model_id)
        model.category, model.name, model.params = "video", "kling-4.0", {}
        provider = await db.get(Provider, runtime.provider_id)
        provider.provider_key = "kling"

    doc = runtime.document
    doc["cards"] = [
        {"id": card_id, "type": "model.video", "video_intent": intent, "model_id": runtime.model_id,
         "config": {"ratio": "16:9", "seconds": 5, "resolution": "720p"},
         "prompt": {"segments": [{"kind": "text", "id": f"{card_id}-prompt", "text": "暮色中的海岸"}]}}
        for card_id, intent in (
            ("generate", "generate"), ("edit", "edit"),
            ("edit-again", "edit"), ("generate-again", "generate"),
        )
    ]
    doc["edges"] = []
    doc["input_order"] = {}
    for source, target, port in (
        ("generate", "edit", "base_video"), ("generate", "edit-again", "base_video"),
        ("edit", "edit-again", "base_video"), ("edit", "generate-again", "reference_video"),
    ):
        edge_id = f"{source}-to-{target}"
        doc["edges"].append({"id": edge_id, "source_card": source, "source_port": "video",
                             "target_card": target, "target_port": port})
        doc["input_order"].setdefault(target, {}).setdefault(port, []).append(edge_id)

    async def save(document, revision, name):
        response = await runtime.client.put(runtime.url, json={
            "request_id": name, "expected_revision": revision, "document": document,
        })
        assert response.status_code == 200, response.text

    async def data(method, path, **kwargs):
        response = await runtime.client.request(method, runtime.url + path, **kwargs)
        assert response.status_code == 200, response.text
        return response.json()["data"]

    async def preview(card_id):
        return await data("POST", "/precheck", json={"card_id": card_id})

    async def candidates(card_id):
        return (await data("GET", f"/cards/{card_id}/outputs"))["candidates"]

    clips = {f"result-{index}": _kling_test_clip(tmp_path / f"{index}.mp4", color)
             for index, color in enumerate(("blue", "red", "green", "yellow"), 1)}

    async def sign(*, key, content_type, membership, authorize, expected_hash):
        assert membership.tenant_id == "default"
        await authorize()
        assert content_type == "video/mp4"
        name, = [name for name, content in clips.items() if content == image_storage[key][0]]
        return f"https://storage.test/{name}.mp4?X-Amz-Expires=3600"

    monkeypatch.setattr("app.core.storage.prepare_provider_media_url", sign)
    posts = []

    def remote(request):
        if request.method == "POST":
            posts.append(json.loads(request.content))
            return httpx.Response(200, json={"code": 0, "data": {"id": f"result-{len(posts)}"}})
        if request.url.host == "media.test":
            return httpx.Response(200, content=clips[request.url.path.removeprefix("/")],
                                  headers={"Content-Type": "video/mp4"})
        task_id = request.url.params["task_ids"]
        return httpx.Response(200, json={"code": 0, "data": [{"id": task_id, "status": "succeeded",
            "outputs": [{"type": "video", "url": f"https://media.test/{task_id}"}]}]})

    async with httpx.AsyncClient(transport=httpx.MockTransport(remote)) as client:
        worker = TaskWorker(runtime.sessions, client=client)

        async def run(card_id):
            checked = await preview(card_id)
            assert checked["can_run"], checked
            await data("POST", "/runs", json={"request_id": f"run-{card_id}", "preview_token": checked["preview_token"]})
            for _ in range(2):
                await worker.tick()
                await asyncio.gather(*worker.jobs.values())
                await asyncio.sleep(0)

        try:
            await save(doc, 1, "wire-while-empty")
            reopened = (await data("GET", ""))["document"]
            assert {link["id"] for link in reopened["edges"]} >= {link["id"] for link in doc["edges"]}
            blocked = await preview("edit")
            assert blocked["can_run"] and not blocked["input"]["video_media"].get("base_video"), blocked
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
            assert not posts

            await run("generate")
            assert len(posts) == 1
            generated, = await candidates("edit")
            assert generated["available"] and generated["source"]["card_id"] == "generate"
            assert not (await preview("edit"))["input"]["video_media"].get("base_video")

            current = (await data("GET", ""))["document"]
            for card in current["cards"]:
                if card["id"] in {"edit", "edit-again"}:
                    card["input_bindings"] = [{"id": "adopt-generated", "input_port": "base_video",
                                               "source": generated["source"]}]
            await save(current, 2, "adopt-upstream-generation")
            await run("edit")

            current = (await data("GET", ""))["document"]
            for card_id, port in (("edit-again", "base_video"), ("generate-again", "reference_video")):
                available = await candidates(card_id)
                edited = next((item for item in available if item["source"]["card_id"] == "edit"), None)
                assert edited is not None, (card_id, available)
                assert edited["available"] and edited["file_id"] != generated["file_id"]
                card = next(item for item in current["cards"] if item["id"] == card_id)
                adopted_sources = [binding["source"] for binding in card["input_bindings"]]
                assert adopted_sources == ([generated["source"]] if card_id == "edit-again" else [])
                card["input_bindings"] = [{"id": f"adopt-{card_id}", "input_port": port, "source": edited["source"]}]
            await save(current, 3, "adopt-upstream-edit")
            await run("edit-again")
            await run("generate-again")
        finally:
            worker.text_pool.shutdown(wait=False)

    assert [[(part["type"], part["url"].split("?")[0]) for part in body["contents"] if "url" in part]
            for body in posts] == [
        [], [("base_video", "https://storage.test/result-1.mp4")],
        [("base_video", "https://storage.test/result-2.mp4")],
        [("feature_video", "https://storage.test/result-2.mp4")],
    ]



def _kling_test_clip(path, color):
    import subprocess

    subprocess.run([
        "ffmpeg", "-v", "error", "-f", "lavfi", "-i", f"color=c={color}:s=32x24:r=10:d=5",
        str(path),
    ], check=True)
    return path.read_bytes()


@pytest.mark.asyncio
@pytest.mark.parametrize(("declared_limit", "audio_preference"), [(None, None), (3, False)])
async def test_kling_3_ordinary_references_precheck_submit_and_poll(runtime, image_storage, subject_image_bytes, declared_limit, audio_preference):
    from app.api.v1.routes.studio.files import router
    from app.task_worker import TaskWorker

    runtime.app.include_router(router, prefix='/files')
    async with runtime.sessions.begin() as db:
        model = await db.get(Model, runtime.model_id)
        model.category, model.name = 'video', 'kling-3.0'
        model.capability_profile = {'video_modes': {'reference_images': {
            'supported': True, 'reference_kinds': ['image'], 'max_references': declared_limit,
        }}}
        (await db.get(Provider, runtime.provider_id)).provider_key = 'kling'

    cards, bindings, edges, file_ids = [], [], [], []
    for i in range(1, 8):
        card_id = f'image-{i}'
        uploaded = await runtime.client.post('/files/upload', files={
            'file': (f'{card_id}.png', subject_image_bytes + bytes([i]), 'image/png'),
        }, data={'project_id': runtime.project_id, 'usage_kind': 'canvas_upload', 'source_ref': runtime.canvas_id})
        assert uploaded.status_code == 201, uploaded.text
        file_id = uploaded.json()['data']['id']
        file_ids.append(file_id)
        cards.append({'id': card_id, 'type': 'content.image', 'file_id': file_id})
        source = {'canvas_id': runtime.canvas_id, 'card_id': card_id, 'port_id': 'image', 'position': 0}
        bindings.append({'id': card_id, 'source': source, 'input_port': 'reference_image'})
        edges.append({'id': card_id, 'source_card': card_id, 'source_port': 'image',
                      'target_card': 'video', 'target_port': 'reference_image'})
    config = {'ratio': '16:9', 'seconds': 13, 'resolution': '1080p'}
    if audio_preference is not None:
        config['audio'] = audio_preference
    cards.append({'id': 'video', 'type': 'model.video', 'model_id': runtime.model_id,
                  'config': config,
                  'input_bindings': bindings, 'prompt': {'segments': [
                      {'kind': 'text', 'id': 'prompt', 'text': '参考 '},
                      {'kind': 'reference', 'id': 'mention', 'binding_id': 'image-7', 'source': bindings[-1]['source']},
                  ]}})
    doc = runtime.document
    doc.update(cards=cards, edges=edges, input_order={'video': {'reference_image': [e['id'] for e in edges]}})
    saved = await runtime.client.put(runtime.url, json={'request_id': 'kling-ordinary', 'expected_revision': 1, 'document': doc})
    assert saved.status_code == 200, saved.text
    result = await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'video'})
    preview = result.json()['data']
    assert preview['can_run'], preview['diagnostics']
    assert [d['code'] for d in preview['diagnostics']] == (
        ['VIDEO_REFERENCE_DECLARATION_MISMATCH'] if declared_limit else []
    )
    assert [r['file_id'] for r in preview['input']['video_media']['reference_images']] == file_ids
    assert preview['model']['params']['resolution'] == '1080p'
    assert preview['model']['params']['audio'] is (audio_preference is not False)
    accepted = await runtime.client.post(runtime.url + '/runs', json={
        'request_id': 'kling-ordinary', 'preview_token': preview['preview_token'],
    })
    assert accepted.status_code == 200, accepted.text

    requests = []
    def remote(request):
        requests.append(request)
        if request.method == 'POST':
            assert request.url.path.endswith('/omni-video/kling-3.0-omni')
            body = json.loads(request.content)
            assert body['settings'] == {'aspect_ratio': '16:9', 'duration': 13, 'resolution': '1080p',
                                        'audio': 'off' if audio_preference is False else 'native', 'multi_shot': False}
            assert body['contents'][0] == {'type': 'prompt', 'text': '参考 @image_7'}
            assert [(item['type'], item['id'], base64.b64decode(item['url'].split(',', 1)[1]))
                    for item in body['contents'][1:]] == [
                        ('refer_image', f'image_{i}', subject_image_bytes + bytes([i])) for i in range(1, 8)
                    ]
            return httpx.Response(200, json={'data': {'id': 'ordinary-task'}})
        if request.url.host == 'media.test':
            return httpx.Response(200, content=b'generated video', headers={'Content-Type': 'video/mp4'})
        assert request.url.path.endswith('/tasks')
        assert request.url.params['task_ids'] == 'ordinary-task'
        return httpx.Response(200, json={'data': [
            {'id': 'unrelated', 'status': 'failed'},
            {'id': 'ordinary-task', 'status': 'succeeded', 'outputs': [{'type': 'video', 'url': 'https://media.test/out.mp4'}]},
        ]})

    async with httpx.AsyncClient(transport=httpx.MockTransport(remote)) as client:
        worker = TaskWorker(runtime.sessions, client=client)
        try:
            for _ in range(2):
                await worker.tick()
                await asyncio.gather(*worker.jobs.values())
                await asyncio.sleep(0)
        finally:
            worker.text_pool.shutdown(wait=False)
    node = (await runtime.client.get(runtime.url + '/runtime')).json()['data']['runs'][-1]['nodes'][0]
    assert node['status'] == 'succeeded', (node.get('stage'), node.get('error_message'),
                                           [(r.method, str(r.url)) for r in requests])
    assert [r['file_id'] for r in node['provider_receipt']['images']] == file_ids
    assert image_storage['generated/' + accepted.json()['data']['task_ids'][0] + '/0'][0] == b'generated video'


def test_shot_scope_prefers_selected_front_view_and_never_adds_dialogue_names():
    draft = document([{'kind': 'text', 'id': 'body', 'text': '林渡背影问：“江涛在哪里？”'}]).model_dump(mode='json')
    draft['cards'][2] = {'type': 'reference.character', 'id': 'unused', 'name': '江涛', 'object_id': 'other',
                         'image_binding': {'file_id': 'other'}}
    draft['cards'].append({'type': 'direction.shot', 'id': 'shot',
        'productions': [{'model_card_id': 'v', 'role': 'segment'}],
        'participants': [{'participant_id': 'young', 'identity': '林渡', 'look': '青年', 'visible': '背影',
                          'references': [{'card_id': 'a', 'file_id': 'a', 'purpose': '正面照'}]}]})
    cap = CanvasModelCapability(model_id='m', modality='video', input_ports=['subject_image'], ratios=['16:9'])
    compiled = compile_card(CanvasDocument.model_validate(draft), 'v', capability=cap)
    assert compiled.automatic_subject_images == {'a': '林渡-青年'}
    shot = draft['cards'][-1]
    shot['participants'][0]['references'].append({'card_id': 'b', 'file_id': 'b', 'purpose': '服饰'})
    ambiguous = compile_card(CanvasDocument.model_validate(draft), 'v', capability=cap)
    assert not ambiguous.can_run and not ambiguous.automatic_subject_images
    assert any(issue.code == 'SUBJECT_IMAGE_AMBIGUOUS' and 'run' in issue.blocks for issue in ambiguous.diagnostics)
    video = next(item for item in draft['cards'] if item['id'] == 'v')
    video['input_bindings'] = [{'id': 'chosen', 'input_port': 'subject_image', 'subject_name': '林渡-青年',
                                 'source': ref('b')['source']}]
    chosen = compile_card(CanvasDocument.model_validate(draft), 'v', capability=cap)
    assert not chosen.automatic_subject_images and chosen.video_media.subjects[0].media[0].file_id == 'b'
    video['input_bindings'][0]['source'] = ref('unused')['source']
    draft['cards'][2].pop('image_binding')
    stale = compile_card(CanvasDocument.model_validate(draft), 'v', capability=cap)
    assert not stale.can_run and not stale.automatic_subject_images
    assert any(issue.code == 'SUBJECT_IMAGE_UNAVAILABLE' and 'run' in issue.blocks for issue in stale.diagnostics)


def test_shot_scope_requires_a_choice_between_indistinguishable_participants():
    draft = document([{'kind': 'text', 'id': 'body', 'text': '林渡回头'}]).model_dump(mode='json')
    draft['cards'].append({'type': 'direction.shot', 'id': 'shot',
        'productions': [{'model_card_id': 'v', 'role': 'segment'}],
        'participants': [{'participant_id': key, 'identity': '林渡',
                          'references': [{'card_id': key, 'file_id': key, 'purpose': '造型'}]} for key in ('a', 'b')]})
    cap = CanvasModelCapability(model_id='m', modality='video', input_ports=['subject_image'], ratios=['16:9'])
    compiled = compile_card(CanvasDocument.model_validate(draft), 'v', capability=cap)
    assert not compiled.can_run
    assert any(issue.code == 'SUBJECT_IMAGE_AMBIGUOUS' and 'run' in issue.blocks for issue in compiled.diagnostics)


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['sqlite', 'mysql'], indirect=True)
@pytest.mark.parametrize(('field', 'value'), [('ratio', '17:13'), ('resolution', '9999p')])
async def test_frame_conflict_preserves_source_until_explicit_correction(runtime, image_storage, field, value):
    await save_video_inputs(runtime, 'vidu', [
        {'id': 'prompt', 'kind': 'text', 'text': '镜头缓慢推进'}, instruction('首帧参考', ['a']),
    ])
    client, url = runtime.client, runtime.url
    saved = (await client.get(url)).json()['data']
    card = saved['document']['cards'][-1]
    card['config']['resolution'] = '720p'
    original = card['config'].copy()
    saved['document']['cards'].insert(0, {'id': 'shot', 'type': 'direction.shot',
        'productions': [{'model_card_id': 'v', 'role': 'segment'}]})
    async with runtime.sessions.begin() as db:
        model = await db.get(Model, runtime.model_id)
        model.capability_profile = {'video_modes': {'first_frame': {
            'supported': True, 'ratios': ['16:9'],
            'duration_by_resolution': {'720p': {'min_seconds': 1, 'max_seconds': 15},
                                       '1080p': {'min_seconds': 1, 'max_seconds': 15}},
        }}}
    card['config'][field] = value
    for revision, expected in [(2, False), (3, True)]:
        response = await client.put(url, json={'request_id': f'frame-{revision}',
            'expected_revision': revision, 'document': saved['document']})
        assert response.status_code == 200, response.text
        preview = (await client.post(url + '/precheck', json={'card_id': 'v'})).json()['data']
        assert preview['can_run'] is expected, preview['diagnostics']
        reopened = (await client.get(url)).json()['data']['document']['cards'][-1]
        assert reopened['config'] == card['config']
        assert reopened['input_bindings'] == card['input_bindings']
        if not expected:
            assert any(d['target']['path'] == ['config', field] and 'run' in d['blocks']
                       for d in preview['diagnostics'])
            card['config'] = original

"""Assistant reference-media behavior at the canvas and provider interfaces."""

from base64 import b64decode
import io
import json
import subprocess

import httpx
from PIL import Image
import pytest

from app.core import storage
from app.models.llm import Model, ModelSettings, Provider
from tests.test_agent_tool_access import local_agent  # pylint: disable=unused-import
from tests.canvas_urls import append_canvas_path, canvas_url, seed_scene_canvas
from tests.chat_events import (canvas_chat_url, observe_canvas_turn, read_canvas_chat_snapshot, read_canvas_events,
                               wait_for_chat_event)
from tests.test_generation_canvas_api import canvas_client, canvas_file_store  # pylint: disable=unused-import


@pytest.fixture
def recorded_media_storage(canvas_client, monkeypatch):
    """Make uploaded bytes available to the real media decoder."""
    objects = {}
    async def upload(*, key, data, **kwargs):
        objects[key] = data.read(), kwargs['content_type']
    async def info(*, key):
        data, mime = objects[key]
        return storage.StoredFileInfo(key=key, url='unused', size=len(data), content_type=mime)
    async def download(*, key):
        return objects[key][0]
    monkeypatch.setattr(storage, 'upload_file', upload)
    monkeypatch.setattr(storage, 'get_file_info', info)
    monkeypatch.setattr(storage, 'download_file', download)
    return canvas_client


@pytest.mark.asyncio
async def test_assistant_sends_and_retains_only_the_selected_reference_images(recorded_media_storage, monkeypatch):
    canvas_client = recorded_media_storage
    requests = []
    real_send = httpx.AsyncClient.send
    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await real_send(client, request, **kwargs)
        body = json.loads(request.content)
        requests.append(body['messages'])
        return httpx.Response(200, request=request, json={
            'id': 'generated-answer', 'object': 'chat.completion', 'created': 1, 'model': body['model'],
            'choices': [{'index': 0, 'finish_reason': 'stop', 'message': {'role': 'assistant', 'content': '比较参考素材 1 和 2'}}],
        })
    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    async with canvas_client.canvas_sessions.begin() as db:
        provider = await db.get(Provider, 'canvas-provider')
        provider.api_key = 'local-test-key'
        model = await db.get(Model, 'canvas-text')
        model.capability_profile = {'image_inputs': {'declaration': 'supported'}}
        db.add(ModelSettings(id=1, default_text_model_id='canvas-text'))

    async def image(name, color):
        buffer = io.BytesIO()
        Image.new('RGB', (12, 12), color).save(buffer, 'PNG')
        response = await canvas_client.post('/files/upload', files={'file': (name, buffer.getvalue(), 'image/png')})
        assert response.status_code == 201, response.text
        return response.json()['data']['id']

    left, right = await image('red.png', 'red'), await image('blue.png', 'blue')
    canvas = (await canvas_client.post('/canvases', json={'name': '自由画布'})).json()['data']
    url = f"/canvases/{canvas['id']}"
    command = {'request_id': 'images', 'text': '比较这两张图片', 'attachment_file_ids': [left, right]}
    sent = await observe_canvas_turn(canvas_client, url, json=command)
    assert sent.receipt.status_code == 202, sent.receipt.text
    result = sent.detail
    assert [(item['file_id'], item['observation']) for item in result['attachments']] == [(left, 'image'), (right, 'image')]
    blocks = requests[0][-1]['content']
    assert len([block for block in blocks if block['type'] == 'image_url']) == 2
    assert left in str(blocks) and right in str(blocks)
    assert (await read_canvas_chat_snapshot(canvas_client, url)).json()['data']['history']['turns'] == [result]
    assert (await observe_canvas_turn(canvas_client, url, json=command)).detail == result
    assert len(requests) == 1
    reversed_files = dict(command, attachment_file_ids=[right, left])
    assert (await observe_canvas_turn(canvas_client, url, json=reversed_files)).receipt.status_code == 409
    assert (await observe_canvas_turn(canvas_client, url, json=dict(command, attachment_file_ids=[right]))).receipt.status_code == 409
    assert len(requests) == 1
    assert (await canvas_client.get(url)).json()['data']['document'] == canvas['document']
    file_details = (await canvas_client.get(f'/files/{left}')).json()['data']
    assert {usage['usage_kind'] for usage in file_details['usages']} == {'canvas_assistant_attachment'}
    other = (await canvas_client.post('/canvases', json={'name': '另一张画布'})).json()['data']
    other_url = f"/canvases/{other['id']}/assistant"
    assert (await read_canvas_chat_snapshot(canvas_client, other_url)).json()['data']['history']['turns'] == []
    await observe_canvas_turn(canvas_client, other_url, json={'request_id': 'message', 'text': '不用参考素材'})
    assert requests[-1][-1]['content'] == '不用参考素材'

    clip = subprocess.run(
        ['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'color=blue:s=16x16:d=1',
         '-c:v', 'mpeg4', '-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4', 'pipe:1'],
        check=True, capture_output=True, timeout=20,
    ).stdout
    uploaded = await canvas_client.post('/files/upload', files={'file': ('clip.mp4', clip, 'video/mp4')})
    assert uploaded.status_code == 201, uploaded.text
    video_id = uploaded.json()['data']['id']
    inquiry = {'request_id': 'video', 'text': '看这段视频和另一张图',
               'attachment_file_ids': [video_id, 'missing-file']}
    answer = await observe_canvas_turn(canvas_client, url, json=inquiry)
    assert answer.receipt.status_code == 202, answer.receipt.text
    videos = answer.detail['attachments']
    assert videos[0]['observation'] == 'video_frame'
    assert videos[0]['at_ms'] == 0
    assert videos[1]['observation'] == 'unavailable'
    blocks = requests[-1][-1]['content']
    assert [block['type'] for block in blocks] == ['text', 'text', 'image_url', 'text']
    assert blocks[2]['image_url']['url'].startswith('data:image/png;base64,')
    assert '视频静帧不能用于判断连续动作' in blocks[0]['text']

    async with canvas_client.canvas_sessions.begin() as db:
        model = await db.get(Model, 'canvas-text')
        model.capability_profile = {}
    limited = await observe_canvas_turn(canvas_client, url, json=dict(inquiry, request_id='limited'))
    assert limited.receipt.status_code == 202, limited.receipt.text
    assert [item['observation'] for item in limited.detail['attachments']] == ['unavailable', 'unavailable']
    blocks = requests[-1][-1]['content']
    assert [block['type'] for block in blocks] == ['text', 'text', 'text']
    assert '当前助手模型或接入无法读取图片' in blocks[0]['text']

    foreign = await canvas_client.post(
        '/files/upload', files={'file': ('foreign.png', b'foreign', 'image/png')},
        data={'project_id': 'other', 'usage_kind': 'generation_upload'},
    )
    foreign_id = foreign.json()['data']['id']
    scene = (await seed_scene_canvas(canvas_client, '/canvases/p', json={'name': '项目画布'})).json()['data']
    scene_url = canvas_url(f"/canvases/p/{scene['id']}")
    response = await observe_canvas_turn(canvas_client, append_canvas_path(scene_url, '/assistant'), json={
        'request_id': 'foreign', 'text': '找参考', 'attachment_file_ids': [foreign_id],
    })
    assert response.receipt.status_code == 202, response.receipt.text
    assert response.detail['attachments'] == [{
        'file_id': foreign_id, 'name': None, 'file_type': None, 'observation': 'unavailable', 'at_ms': None,
    }]

    assert (await canvas_client.delete(url, params={'expected_revision': canvas['revision']})).status_code == 200
    file_details = (await canvas_client.get(f'/files/{left}')).json()['data']
    assert file_details['usages'] == []


@pytest.mark.asyncio
async def test_review_reports_only_the_interval_and_tracks_sent_to_the_provider(recorded_media_storage, monkeypatch):
    """Review the same three-second clip with each progressively richer input capability."""
    canvas_client = recorded_media_storage
    requests = []
    real_send = httpx.AsyncClient.send

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await real_send(client, request, **kwargs)
        payload = json.loads(request.content)
        seen = [message for message in payload['messages'] if message['role'] == 'tool']
        if seen:
            assert '证据' in json.loads(seen[0]['content'])['instructions']
            message = {'role': 'assistant', 'content': '保留这段节奏，先核对观察证据，再决定是否调整运镜。'}
            reason = 'stop'
        else:
            requests.append(next(message['content'] for message in reversed(payload['messages']) if message['role'] == 'user'))
            message = {'role': 'assistant', 'tool_calls': [{
                'index': 0, 'id': 'review-skill', 'type': 'function', 'function': {
                    'name': 'load_canvas_skill', 'arguments': '{"skill_id":"footage-review"}',
                },
            }]}
            reason = 'tool_calls'
        base = {'id': 'review-reply', 'created': 1, 'model': payload['model']}
        if payload.get('stream'):
            event = {**base, 'object': 'chat.completion.chunk',
                     'choices': [{'index': 0, 'finish_reason': reason, 'delta': message}]}
            return httpx.Response(200, request=request, headers={'content-type': 'text/event-stream'},
                                  content=f'data: {json.dumps(event)}\n\ndata: [DONE]\n\n')
        return httpx.Response(200, request=request, json={
            **base, 'object': 'chat.completion',
            'choices': [{'index': 0, 'finish_reason': reason, 'message': message}],
        })

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    async with canvas_client.canvas_sessions.begin() as db:
        provider = await db.get(Provider, 'canvas-provider')
        provider.api_key = 'local-test-key'
        provider.provider_key = 'aliyun_bailian'
        model = await db.get(Model, 'canvas-text')
        model.name = 'qwen3.8-omni-flash'
        db.add(ModelSettings(id=1, default_text_model_id='canvas-text'))

    clip = subprocess.run([
        'ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=128x128:r=10:d=3', '-f', 'lavfi',
        '-i', 'sine=frequency=600:sample_rate=16000:duration=3',
        '-c:v', 'libx264', '-bf', '0', '-threads', '1', '-c:a', 'aac',
        '-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4', 'pipe:1',
    ], check=True, capture_output=True, timeout=15).stdout
    uploaded = await canvas_client.post('/files/upload', files={'file': ('known-timing.mp4', clip, 'video/mp4')})
    assert uploaded.status_code == 201, uploaded.text
    file_id = uploaded.json()['data']['id']
    canvas = (await canvas_client.post('/canvases', json={'name': '样片审看'})).json()['data']
    url = f"/canvases/{canvas['id']}"
    from tests.test_generation_canvas_checks import save_canvas
    canvas['document']['cards'].append({'id': 'check', 'type': 'review.check', 'check_model_id': 'canvas-text'})
    await save_canvas(canvas_client, url, canvas['document'], canvas['revision'])
    for video, audio, evidence in [(False, False, 'video_frame'), (True, False, 'video_sequence'),
                                   (True, True, 'video_with_audio')]:
        async with canvas_client.canvas_sessions.begin() as db:
            model = await db.get(Model, 'canvas-text')
            model.capability_profile = {
                'image_inputs': True, 'video_inputs': video, 'audio_inputs': audio, 'tool_calling': True,
            }
        response = await observe_canvas_turn(canvas_client, url, json={
            'request_id': evidence, 'text': '只评估运镜和声画同步', 'attachment_file_ids': [file_id],
        })
        assert response.receipt.status_code == 202, response.receipt.text
        turn = response.detail
        reports = await canvas_client.get(url + '/checks/check/reports')
        assert reports.raise_for_status().json()['data'] == []
        observation = turn['attachments'][0]
        assert observation['observation'] == evidence
        assert turn['skills'] == [{'id': 'footage-review', 'name': '成片审看', 'version': '1.0.0'}]
        blocks = requests[-1]
        if not video:
            assert observation['at_ms'] == 0
            assert [b['type'] for b in blocks].count('image_url') == 1
            assert '视频静帧不能用于判断连续动作' in blocks[0]['text']
            continue
        assert 2_900 <= observation['end_ms'] - observation['start_ms'] <= 3_200
        encoded = next(block['video_url']['url'] for block in blocks if block['type'] == 'video_url')
        assert encoded.startswith('data:video/mp4;base64,')
        probe = subprocess.run([
            'ffprobe', '-v', 'error', '-show_entries', 'stream=codec_type', '-of', 'json', 'pipe:0',
        ], input=b64decode(encoded.split(',', 1)[1]), capture_output=True, check=True, timeout=15)
        kinds = {stream['codec_type'] for stream in json.loads(probe.stdout)['streams']}
        assert kinds == ({'video', 'audio'} if audio else {'video'})
        if audio:
            assert observation['start_ms'] <= observation['audio_start_ms'] < observation['audio_end_ms'] <= observation['end_ms']
        else:
            assert observation.get('audio_start_ms') is None
    async with canvas_client.canvas_sessions.begin() as db:
        (await db.get(Model, 'canvas-text')).params = {'use_responses_api': True}
    sent = len(requests)
    incompatible = await observe_canvas_turn(canvas_client, url, json={
        'request_id': 'responses-video', 'text': '审看连续视频', 'attachment_file_ids': [file_id],
    })
    assert incompatible.receipt.status_code == 202 and incompatible.event['type'] == 'turn.interrupted'
    assert incompatible.detail['error_code'] == 'ASSISTANT_MODEL_INPUT_UNSUPPORTED'
    assert len(requests) == sent
    assert (await canvas_client.get(url + '/runtime')).json()['data']['runs'] == []


@pytest.mark.asyncio
async def test_revoked_reference_cannot_return_through_summary_or_same_name(recorded_media_storage, local_agent):
    """撤销对另一成员原件的访问，重查旧 ID 时不能用自己的同名图或旧摘要作答。"""
    from app.api.identity import get_identity_provider
    from tests.chat_events import canvas_chat_url
    from tests.test_experiment_access import Members

    client = recorded_media_storage
    _, receipts, cases, url = local_agent
    members = Members()
    members.tenant = 'default'
    client._transport.app.dependency_overrides[get_identity_provider] = lambda: members
    async with client.canvas_sessions.begin() as db:
        provider = await db.get(Provider, 'canvas-provider')
        provider.api_key, provider.base_url = 'local-test-key', url
        (await db.get(Model, 'canvas-text')).capability_profile = {'image_inputs': {'declaration': 'supported'}}
        db.add(ModelSettings(id=1, default_text_model_id='canvas-text'))

    async def upload(color):
        buffer = io.BytesIO()
        Image.new('RGB', (12, 12), color).save(buffer, 'PNG')
        response = await client.post('/files/upload', files={'file': ('same.png', buffer.getvalue(), 'image/png')})
        assert response.status_code == 201, response.text
        return response.json()['data']['id']

    original = await upload('blue')
    members.user, members.admin = 'admin', True
    own = await upload('red')
    canvas = (await client.post('/canvases', json={'name': '读图'})).json()['data']
    path = f"/canvases/{canvas['id']}"
    cases.extend((reply, 'stop') for reply in ['深蓝背景', '一', '二', '三', '蓝色调摘要', '原件不可用'])
    command = {'request_id': 'first', 'text': '核对旧版底色', 'attachment_file_ids': [original]}
    first = await observe_canvas_turn(client, path, json=command)
    assert first.detail['attachments'][0]['observation'] == 'image'
    assert 'image_url' in str(receipts[0]['request']['messages'])
    for index in range(3):
        sent = await observe_canvas_turn(client, path, json={'request_id': str(index), 'text': '继续'})
        assert sent.receipt.status_code == 202
    assert (await client.post(canvas_chat_url(path) + '/compact')).json()['data'] is True
    assert '深蓝背景' in str(receipts[-1]['request']['messages'])

    members.admin = False
    assert (await client.get(f'/files/{original}')).status_code == 404
    assert (await client.get(f'/files/{own}')).status_code == 200
    later = await observe_canvas_turn(client, path, json=dict(command, request_id='later', text='再查这张图'))
    assert later.receipt.status_code == 202, later.receipt.text
    assert later.detail['attachments'][0]['observation'] == 'unavailable'
    assert len(receipts) == 6
    actual = str(receipts[-1]['request']['messages'])
    assert 'unavailable' in actual
    for excluded in ('image_url', own, 'same.png', '蓝色调摘要', '深蓝背景', '核对旧版底色'):
        assert excluded not in actual


async def _review_canvas(client, scope, members=None):
    async with client.canvas_sessions.begin() as db:
        provider = await db.get(Provider, 'canvas-provider')
        provider.api_key = 'local-test-key'
        provider.provider_key = 'aliyun_bailian'
        model = await db.get(Model, 'canvas-text')
        model.name = 'qwen3.8-omni-flash'
        model.capability_profile = {'video_inputs': scope != 'frame', 'image_inputs': True, 'tool_calling': True}
        db.add(ModelSettings(id=1, default_text_model_id=model.id))
    ids = []
    for color in ('red', 'green', 'blue'):
        clip = subprocess.run([
            'ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', f'color=c={color}:s=128x128:r=10:d=2',
            '-c:v', 'libx264', '-bf', '0', '-threads', '1', '-movflags', 'frag_keyframe+empty_moov',
            '-f', 'mp4', 'pipe:1',
        ], check=True, capture_output=True, timeout=15).stdout
        upload = await client.post('/files/upload', files={'file': (color + '.mp4', clip, 'video/mp4')})
        ids.append(upload.json()['data']['id'])
    if members:
        members.user, members.admin = 'admin', True
    canvas = (await client.post('/canvases', json={'name': '衔接'})).json()['data']
    url = f"/canvases/{canvas['id']}"
    draft = {**canvas['document'], 'cards': [
        {'id': key, 'type': 'model.video', 'prompt': {'segments': [{'id': 'p', 'kind': 'text', 'text': text}]}}
        for key, text in [('target', '蓝色风筝'), ('excluded', '橘色雨伞')]
    ]}
    tasks = [
        {'id': 'review', 'role': 'footage-continuity-review', 'task': '核对衔接',
         'attachment_file_ids': [ids[2], ids[0]]},
        {'id': 'design', 'role': 'storyboard-design', 'task': '建议改镜',
         'card_ids': ['target'], 'depends_on': ['review']},
    ]
    return ids, canvas, url, draft, tasks


@pytest.mark.asyncio
@pytest.mark.parametrize('scope', ['allowed', 'omitted', 'unknown', 'duplicate', 'expanded', 'ungranted', 'frame', 'empty', 'insufficient', 'protected',
                                   'approval', 'edit_tool', 'invalid_tool'])
async def test_delegated_review_scopes_clips_before_design(recorded_media_storage, monkeypatch, scope):
    client = recorded_media_storage
    ids, canvas, url, draft, tasks = await _review_canvas(client, scope)
    if scope == 'protected':
        from app.services.execution_limits import OPERATION_LIMITS
        monkeypatch.setitem(OPERATION_LIMITS, 'requests', 3)
        tasks[1].pop('depends_on')
        tasks[0]['depends_on'] = ['design']
        tasks.insert(0, {'id': 'extra', 'role': 'storyboard-design', 'task': '额外探索'})
    if scope == 'omitted':
        tasks[0].pop('attachment_file_ids')
    elif scope == 'expanded':
        tasks[0]['attachment_file_ids'].append(ids[1])
    elif scope == 'duplicate':
        tasks[0]['attachment_file_ids'] = [ids[0], ids[0]]
    elif scope == 'unknown':
        tasks[0]['attachment_file_ids'][1] = 'missing'
    calls = []
    real_send = httpx.AsyncClient.send

    async def respond(http_client, request, **kwargs):
        if request.url.host != 'example.test':
            return await real_send(http_client, request, **kwargs)
        body = json.loads(request.content)
        calls.append(body)
        review = {'empty': '', 'insufficient': '证据不足：未观察到转场'}.get(scope, '蓝切红反差大')
        answer = {'role': 'assistant', 'content': {2: review, 3: '增加过渡镜头'}.get(len(calls), '综合建议')}
        if len(calls) == 2 and scope == 'approval':
            answer['content'] = '{"decision":"approve","reason":"代为同意"}'
        if len(calls) == 2 and scope in ('edit_tool', 'invalid_tool'):
            answer['content'] = '代为同意'
            answer['tool_calls'] = [{
                'index': 0, 'id': 'edit', 'type': 'function', 'function': {
                    'name': 'submit_canvas_approval', 'arguments': '{}' if scope == 'edit_tool' else '{',
                },
            }]
        if scope == 'insufficient' and len(calls) == 3:
            assert '未观察到转场' in str(body['messages']) and 'blocked' in str(body['messages'])
            answer['content'] = '未观察到转场，暂停改镜'
        if len(calls) == 1:
            answer = {'role': 'assistant', 'tool_calls': [{
                'index': 0, 'id': 'dispatch', 'type': 'function', 'function': {
                    'name': 'delegate_canvas_tasks', 'arguments': json.dumps({'tasks': tasks}),
                },
            }]}
        return _clip_response(body, request, answer)

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    command = {
        'review_attachment_file_ids': [] if scope == 'ungranted' else [ids[2], ids[0]],
        'request_id': 'clips', 'text': '只交第三、第一段给审看，核对后再请分镜改镜', 'attachment_file_ids': ids,
        'context': {'draft': draft, 'revision': canvas['revision'], 'scope': 'canvas'},
    }
    if scope == 'allowed':
        for invalid in [[ids[0], ids[0]], ['missing']]:
            rejected = await observe_canvas_turn(client, url, json={**command, 'review_attachment_file_ids': invalid})
            assert rejected.receipt.status_code == 422
        assert not calls
    turn = await observe_canvas_turn(client, url, json=command)
    assert turn.receipt.status_code == 202
    if scope == 'protected':
        assert len(calls) == 3
        assert '建议改镜' in str(calls[1]) and 'video_url' in str(calls[2])
        assert turn.event['type'] == 'turn.interrupted'
        return
    if scope == 'allowed':
        replay = await observe_canvas_turn(client, url, json={**command, 'review_attachment_file_ids': ids})
        assert replay.receipt.status_code == 409
    assert turn.detail['proposal'] is None
    turns = (await read_canvas_chat_snapshot(client, url)).json()['data']['history']['turns']
    assert turns[-1]['subtasks'] == turn.detail['subtasks']
    if scope != 'allowed':
        assert [item['status'] for item in turn.detail['subtasks']] == ['failed', 'blocked']
        if scope in ('approval', 'edit_tool', 'invalid_tool'):
            assert len(calls) == 3 and not calls[1].get('tools')
            assert '代为同意' not in str(calls[-1])
            assert 'blocked' in str(calls[-1])
            assert (await client.get(url)).json()['data']['revision'] == canvas['revision']
            return
        if scope == 'insufficient':
            assert '未观察到转场，暂停改镜' in turn.detail['reply']
        assert len(calls) == (3 if scope in ('empty', 'insufficient') else 2)
        return
    assert len(calls) == 4
    main, review, design, synthesis = calls

    def videos(body):
        return [block['video_url'] for block in body['messages'][-1]['content'] if block['type'] == 'video_url']

    red, _, blue = videos(main)
    assert videos(review) == [blue, red] and blue != red
    assert ids[1] not in str(review) and 'green.mp4' not in str(review)
    assert not review.get('tools') and not design.get('tools')
    payload = json.loads(design['messages'][-1]['content'])
    assert payload['前置结果'] == ['蓝切红反差大']
    assert payload['前置范围'] == [{'任务编号': 'review', '卡片编号': [], '观察方式': ['video_sequence', 'video_sequence']}]
    assert '蓝色风筝' in str(payload) and '橘色雨伞' not in str(design)
    assert all(key not in str(design) for key in ids) and 'video_url' not in str(design)
    assert '增加过渡镜头' in str(synthesis)
    reviewed, designed = turn.detail['subtasks']
    assert [item['file_id'] for item in reviewed['evidence']] == [ids[2], ids[0]]
    assert [skill['id'] for skill in reviewed['skills']] == ['footage-review']
    assert designed['status'] == 'completed' and designed['evidence'] == []


@pytest.mark.asyncio
@pytest.mark.parametrize('change', ['owner', 'model', 'limited', 'revoked'])
async def test_specialist_takeover_after_review(recorded_media_storage, monkeypatch, tmp_path, change):
    import asyncio
    import sqlite3

    client = recorded_media_storage
    if change == 'limited':
        from app.services.execution_limits import OPERATION_LIMITS
        monkeypatch.setitem(OPERATION_LIMITS, 'requests', 4)
    members = None
    if change == 'revoked':
        from app.api.identity import get_identity_provider
        from tests.test_experiment_access import Members
        members = Members()
        members.tenant = 'default'
        client._transport.app.dependency_overrides[get_identity_provider] = lambda: members
    ids, canvas, url, draft, tasks = await _review_canvas(client, 'allowed', members)
    session = canvas_chat_url(url)
    command = {
        'review_attachment_file_ids': [ids[2], ids[0]], 'attachment_file_ids': ids,
        'request_id': 'restart', 'text': '先审看再分镜',
        'context': {'draft': draft, 'revision': canvas['revision'], 'scope': 'canvas'},
    }
    calls = []
    real_send = httpx.AsyncClient.send

    async def respond(http_client, request, **kwargs):
        if request.url.host != 'example.test':
            return await real_send(http_client, request, **kwargs)
        body = json.loads(request.content)
        calls.append(body)
        number = len(calls)
        answer = {'role': 'assistant', 'content': {2: '蓝切红反差大', 4: '增加过渡镜头'}.get(number, '综合建议')}
        if number == 2 and change == 'model':
            await asyncio.sleep(2)
        if members and number > 1:
            if '核对衔接' in str(body) and not body.get('tools'):
                answer['content'] = '蓝切红反差大'
            elif '独立规划' in str(body) and not body.get('tools'):
                answer['content'] = '保留风筝'
            elif not body.get('tools'):
                answer['content'] = '依照反差增加过渡镜头'
        elif number in (1, 3):
            if members:
                batch = [*tasks, dict(tasks[1], id='independent', task='独立规划', depends_on=[])]
            elif number == 1:
                batch = tasks[:1]
            else:
                batch = [*tasks, dict(tasks[0], id='outside', attachment_file_ids=[ids[1]])]
                if change != 'owner':
                    batch.append(dict(tasks[0], id='repeat'))
            answer = {'role': 'assistant', 'tool_calls': [{
                'index': 0, 'id': f'dispatch-{number}', 'type': 'function', 'function': {
                    'name': 'delegate_canvas_tasks', 'arguments': json.dumps({'tasks': batch}),
                },
            }]}
        return _clip_response(body, request, answer)

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    with sqlite3.connect(tmp_path / 'canvas.db') as db:
        db.execute("""CREATE TRIGGER expire_owner AFTER INSERT ON canvas_assistant_events
            WHEN NEW.kind = 'tool.completed' AND json_extract(NEW.payload, '$.id') = 'dispatch-1' BEGIN
            UPDATE canvas_assistant_sessions SET pending_token='lost', pending_until=CURRENT_TIMESTAMP
            WHERE canvas_id=NEW.canvas_id; END""")
        accepted = await client.post(session + '/turns', json=command)
        assert accepted.status_code == 202
        event = await wait_for_chat_event(client, session, 'restart', 'tool.completed')
    assert len(calls) == (4 if members else 2)
    [review] = [call for call in calls if not call.get('tools') and 'video_url' in str(call)]
    assert ids[1] not in str(review) and str(review).count("'type': 'video_url'") == 2
    if change != 'owner':
        async with client.canvas_sessions.begin() as db:
            db.add(Model(id='frame-model', name='frame-model', category='text', provider_id='canvas-provider',
                         capability_profile={'video_inputs': False, 'image_inputs': True, 'tool_calling': True}))
        chosen = await client.patch(url + '/assistant/model', json={'model_id': 'frame-model'})
        assert chosen.status_code == 200
    if members:
        members.admin = False
        assert (await client.get(f'/files/{ids[2]}')).status_code == 404
    replay = await client.post(session + '/turns', json=command)
    assert replay.status_code == 202 and replay.json() == accepted.json()
    done = await wait_for_chat_event(client, session, 'restart', 'turn.completed', 'turn.interrupted',
                                     after=event['cursor'])
    if members:
        assert done['type'] == 'turn.completed'
        assert len(calls) == 5 and calls[-1].get('tools')
        assert '蓝切红反差大' in str(calls[3])
        for item in (calls[-1], done['detail']):
            assert '蓝切红反差大' not in str(item) and '依照反差增加过渡镜头' not in str(item)
            assert '保留风筝' in str(item) and 'blocked' in str(item)
        return
    assert '蓝切红反差大' in str(calls[2]['messages'])
    if change == 'model':
        assert '上限 300 秒' in str(calls[2]) and '已用 0 秒' not in str(calls[2])
    if change == 'limited':
        assert len(calls) == 4 and calls[-1]['model'] == 'frame-model'
        assert done['type'] == 'turn.interrupted'
        assert '增加过渡镜头' in str(done['detail'])
        return
    assert len(calls) == 5
    assert done['type'] == 'turn.completed'
    [turn] = (await read_canvas_chat_snapshot(client, url)).json()['data']['history']['turns']
    results = {item['id']: item for item in turn['subtasks']}
    assert results['review']['model_id'] == 'canvas-text'
    assert results['outside']['status'] == 'failed'
    assert results['design']['status'] == 'completed'
    assert '蓝切红反差大' in str(calls[3]) and '橘色雨伞' not in str(calls[3])
    if change != 'owner':
        assert results['design']['model_id'] == 'frame-model'
        assert '静帧' in results['repeat']['result']
        assert all(call['model'] == 'frame-model' and 'video_url' not in str(call) for call in calls[2:])
    events = await read_canvas_events(client, url)
    for kind in ('turn.accepted', 'turn.completed'):
        assert sum(event['type'] == kind for event in events) == 1


def _clip_response(body, request, answer):
    if body.get('stream'):
        chunk = {'id': 'clips', 'object': 'chat.completion.chunk', 'created': 1, 'model': body['model'],
                 'choices': [{'index': 0, 'finish_reason': 'tool_calls' if 'tool_calls' in answer else 'stop',
                              'delta': answer}]}
        return httpx.Response(200, request=request, headers={'content-type': 'text/event-stream'},
                              content=f'data: {json.dumps(chunk)}\n\ndata: [DONE]\n\n')
    return httpx.Response(200, request=request, json={
        'id': 'clips', 'object': 'chat.completion', 'created': 1, 'model': body['model'],
        'choices': [{'index': 0, 'finish_reason': 'tool_calls' if 'tool_calls' in answer else 'stop',
                     'message': answer}],
    })

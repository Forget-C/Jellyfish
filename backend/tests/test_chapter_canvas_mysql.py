"""从公开接口核实直接创建请求在 MySQL 下的竞争和重放。"""
import asyncio
from contextlib import asynccontextmanager
from hashlib import sha256
from uuid import uuid4

import pytest
from httpx import ASGITransport, AsyncClient, AsyncHTTPTransport, Response
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.dependencies import get_db
from app.main import app
from app.models.studio_asset_images import CharacterImage
from tests.chapter_save import save_chapter
from tests.services.test_task_mysql import isolated_database_url
from tests.test_generation_canvas_images import image_storage  # noqa: F401


def _serve_text(monkeypatch, respond):
    """只替换外部 HTTP 传输，保留发送前授权、调用身份和迟到结算。"""
    import json

    async def reply(_, request):
        assert request.url.host == 'text.test'
        body = json.loads(request.content)
        text = respond(body['messages'])
        if text is None:
            # 明确拒绝与网络中断有不同的重试权限。
            return Response(400, json={'error': {'message': 'rejected'}})
        if body.get('stream'):
            event = {'choices': [{'index': 0, 'delta': {'role': 'assistant', 'content': text}, 'finish_reason': 'stop'}],
                     'usage': {'prompt_tokens': 300, 'completion_tokens': 80, 'total_tokens': 380}}
            return Response(200, headers={'Content-Type': 'text/event-stream'},
                            text=f"data: {json.dumps(event)}\n\ndata: [DONE]\n\n")
        return Response(200, json={'choices': [{
            'index': 0, 'message': {'role': 'assistant', 'content': text}, 'finish_reason': 'stop',
        }], 'usage': {'prompt_tokens': 300, 'completion_tokens': 80, 'total_tokens': 380}})

    monkeypatch.setattr(AsyncHTTPTransport, 'handle_async_request', reply)


@pytest.mark.integration
@pytest.mark.asyncio
async def test_concurrent_direct_creation():
    engine = create_async_engine(isolated_database_url())
    sessions = async_sessionmaker(engine, expire_on_commit=False)

    async def database():
        async with sessions.begin() as session:
            yield session

    project, chapter = uuid4().hex, uuid4().hex
    app.dependency_overrides[get_db] = database
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test/api/v1/studio/') as client:
            (await client.post('projects', json={'id': project, 'name': project, 'style': '真人都市'})).raise_for_status()
            (await client.post('chapters', json={'id': chapter, 'project_id': project, 'title': '落日',
                                                 'index': 1, 'raw_text': '  '})).raise_for_status()
            path = f'chapters/{chapter}/canvases'
            params = {'project_id': project, 'request_id': str(uuid4())}
            (await save_chapter(client, f'chapters/{chapter}', json={'raw_text': '她关上门。'})).raise_for_status()
            assert (await client.post(path, params={**params, 'project_id': 'other'})).status_code == 404
            first, second = await asyncio.gather(*(client.post(path, params=params) for _ in range(2)))
            created = first.raise_for_status().json()['data']
            assert created == second.raise_for_status().json()['data']
            assert created['project_id'] == project
            assert not created.get('scene')
            document = created['document']
            assert document['fixed_source']['chapter_id'] == chapter
            assert document['fixed_source']['whole_chapter']
            assert document['name'] == '落日 · 画布 01'
            assert [card['text'] for card in document['cards']] == ['她关上门。']
            (await save_chapter(client, f'chapters/{chapter}', json={'raw_text': '她走进房间。'})).raise_for_status()
            replay = (await client.post(path, params=params)).raise_for_status().json()['data']
            assert replay['id'] == created['id']
            assert replay['document'] == document
            assert replay['source_changed']
            listing = (await client.get(path, params={
                'project_id': project, 'focus': created['id'],
            })).raise_for_status().json()['data']
            assert listing['pagination']['total'] == 1
            assert [item['id'] for item in listing['items']] == [created['id']]
            chapters = (await client.get('chapters', params={'project_id': project})).raise_for_status().json()['data']
            assert chapters['items'][0]['canvas_count'] == 1

            draft_path = f'chapters/{chapter}/storyboard-drafts/{uuid4()}'
            edit = {'revision': 0, 'source_version': sha256('她走进房间。'.encode()).hexdigest(),
                    'scenes': [], 'stage': 'division'}
            create, draft = await asyncio.gather(
                client.post(path, params={**params, 'request_id': str(uuid4())}),
                client.put(draft_path, params={'project_id': project}, json=edit))
            saved = draft.raise_for_status().json()['data']
            assert {create.raise_for_status().json()['data']['document']['name'], saved['name']} == {
                '落日 · 画布 02', '落日 · 画布 03'}
            replay = await client.put(draft_path, params={'project_id': project}, json=edit)
            assert replay.raise_for_status().json()['data'] == saved
            next_canvas = await client.post(path, params={**params, 'request_id': str(uuid4())})
            assert next_canvas.raise_for_status().json()['data']['document']['name'] == '落日 · 画布 04'
            other = uuid4().hex
            (await client.post('chapters', json={'id': other, 'project_id': project, 'title': '别章',
                                                  'index': 2, 'raw_text': '另一个故事。'})).raise_for_status()
            for endpoint, target, revision in [('canvases', created['id'], created['revision']),
                                                ('storyboard-drafts', saved['id'], saved['revision'])]:
                payload = {'expected_revision': revision, 'name': '同名'}
                url = f'chapters/{other}/{endpoint}/{target}/name'
                query = {'project_id': project}
                assert (await client.patch(url, params=query, json=payload)).status_code == 404
                url = f'chapters/{chapter}/{endpoint}/{target}/name'
                (await client.patch(url, params=query, json=payload)).raise_for_status()
                assert (await client.patch(url, params=query, json={**payload, 'name': '过期'})).status_code == 409
            assert (await client.get(draft_path, params=query)).json()['data']['name'] == '同名'
            current = (await client.get(draft_path, params=query)).json()['data']
            autosave = {**edit, 'revision': current['revision'],
                        'scenes': [{'id': 'door', 'title': '进门', 'span': {'start': 0, 'end': 6}}]}
            first, duplicate = await asyncio.gather(*(client.put(draft_path, params=query, json=autosave)
                                                       for _ in range(2)))
            result = first.raise_for_status().json()['data']
            assert result == duplicate.raise_for_status().json()['data']
            assert result['revision'] == current['revision'] + 1
            emptied = await client.put(draft_path, params=query, json={**edit, 'revision': result['revision']})
            assert emptied.raise_for_status().json()['data']['scenes'] == []
            late = await client.put(draft_path, params=query, json=autosave)
            assert late.status_code == 409
            assert (await client.get(draft_path, params=query)).json()['data']['scenes'] == []
            listing = (await client.get(path, params=query)).json()['data']['items']
            assert [item['id'] for item in listing if item['name'] == '同名'] == [created['id']]
            editor = draft_path + '/editor'
            windows = [{'X-Storyboard-Window': str(uuid4())} for _ in range(3)]
            opened = await client.post(editor, params=query, headers=windows[0], json={'action': 'open'})
            access = opened.raise_for_status().json()['data']
            assert access['editable']
            read = await client.post(editor, params=query, headers=windows[1], json={'action': 'open'})
            assert not read.raise_for_status().json()['data']['editable']
            take = {'action': 'take', 'epoch': access['epoch']}
            claims = await asyncio.gather(*(client.post(editor, params=query, headers=window, json=take)
                                            for window in windows[1:]))
            assert sorted(response.status_code for response in claims) == [200, 409]
            winner = windows[1 + next(i for i, response in enumerate(claims) if response.is_success)]
            payload = {**autosave, 'revision': emptied.json()['data']['revision']}
            for invalid in [windows[0], {}]:
                stale = await client.put(draft_path, params=query, headers=invalid, json=payload)
                assert stale.status_code == 409
            updated = await client.put(draft_path, params=query, headers=winner, json=payload)
            assert updated.raise_for_status().json()['data']['scenes'][0]['title'] == '进门'
            assert (await client.put(draft_path, params=query, headers=winner, json=edit)).status_code == 409
            await _verify_generation(client, draft_path, query, winner, edit, updated.json()['data']['revision'])
    finally:
        app.dependency_overrides.pop(get_db)
        await engine.dispose()


@asynccontextmanager
async def _default_model(client, *, bounded=False):
    from app.bootstrap import bootstrap_all_registries
    bootstrap_all_registries()
    provider, model = uuid4().hex, uuid4().hex
    llm = 'http://test/api/v1/llm'
    (await client.post(llm + '/providers', json={
        'id': provider, 'name': provider, 'provider_key': 'openai', 'api_key': 'fixture',
        'base_url': 'https://text.test/v1', 'status': 'active'})).raise_for_status()
    (await client.post(llm + '/models', json={
        'id': model, 'name': model, 'category': 'text', 'provider_id': provider})).raise_for_status()
    if bounded:
        # 预留一笔未知回执后仍有重试空间，不更改真实的任务或操作上限。
        (await client.patch(llm + '/models/' + model, json={
            'capability_profile': {'max_output_tokens': 4096}})).raise_for_status()
    settings = llm + '/model-settings'
    original = (await client.get(settings)).raise_for_status().json()['data']['default_text_model_id']
    (await client.put(settings, json={'default_text_model_id': model})).raise_for_status()
    try:
        yield
    finally:
        (await client.put(settings, json={'default_text_model_id': original})).raise_for_status()


async def _verify_generation(client, path, query, window, edit, revision):
    """提交同一请求两次并丢弃首次响应。只产生一个预建目标和一个可执行任务。"""
    async with _default_model(client):
        scenes = [{'id': str(i), 'title': str(i), 'span': {'start': i * 2, 'end': i * 2 + 2},
                   'selected': i != 0, 'predecessor_id': '0' if i == 2 else None} for i in range(3)]
        saved = await client.put(path, params=query, headers=window,
                                 json={**edit, 'revision': revision, 'stage': 'configure', 'scenes': scenes})
        body = {'revision': saved.raise_for_status().json()['data']['revision'], 'request_id': str(uuid4())}

        async def submit(data):
            return await client.post(path + '/generate', params=query, headers=window, json=data)

        first, second = await asyncio.gather(submit(body), submit(body))
        first.raise_for_status()
        received = second.raise_for_status().json()['data']
        assert [run['scene_id'] for run in received['runs']] == ['1']
        assert received['canvas_id']
        assert (await submit({**body, 'scene_id': '2'})).status_code == 409
        scenes[2]['continuity_text'] = '仍在屋内'
        changed = await client.put(path, params=query, headers=window,
                                   json={**edit, 'stage': 'configure', 'revision': body['revision'], 'scenes': scenes})
        current = changed.raise_for_status().json()['data']
        assert current['runs'] == received['runs']
        replay = (await submit(body)).raise_for_status().json()['data']
        assert replay['canvas_id'] == received['canvas_id']
        assert replay['runs'] == received['runs']
        remaining = (await submit({'revision': current['revision'], 'request_id': str(uuid4())})).raise_for_status().json()['data']
        assert [run['scene_id'] for run in remaining['runs']] == ['1', '2']
        assert remaining['canvas_id'] == received['canvas_id']


@pytest.mark.integration
@pytest.mark.asyncio
async def test_storyboard_first_delivery(monkeypatch):
    """同一保存请求可重放。改稿与交付只能有一个成功。"""
    import json
    from langchain_core.language_models.chat_models import BaseChatModel
    from langchain_core.messages import AIMessage
    from langchain_core.outputs import ChatGeneration, ChatResult

    from app import task_worker

    class ExternalModel(BaseChatModel):
        @property
        def _llm_type(self):
            return 'delivery-test'

        def _generate(self, messages, stop=None, run_manager=None, **kwargs):
            args = json.loads(messages[1].content)
            result = {'issues': []} if 'storyboard_draft' in args else {
                'shots': [{'id': 'rain', 'excerpt': args['script_text']}]}
            if 'confirmed_stories' in args:
                result = {'objects': [{'name': '大雨', 'kind': 'scene', 'excerpt': '大雨。'}]}
            return ChatResult(generations=[ChatGeneration(message=AIMessage(content=json.dumps(result, ensure_ascii=False)))])

    monkeypatch.setattr(task_worker, 'build_langchain_chat', lambda **_: ExternalModel())
    engine = create_async_engine(isolated_database_url())
    sessions = async_sessionmaker(engine, expire_on_commit=False)

    async def database():
        async with sessions.begin() as session:
            yield session

    project, chapter = uuid4().hex, uuid4().hex
    app.dependency_overrides[get_db] = database
    worker = task_worker.TaskWorker(sessions)
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test/api/v1/studio/') as client, _default_model(client):
            (await client.post('projects', json={'id': project, 'name': project, 'style': '真人都市'})).raise_for_status()
            raw = '序。窗外大雨。'
            (await client.post('chapters', json={'id': chapter, 'project_id': project, 'title': '雨景',
                                                 'index': 1, 'raw_text': raw})).raise_for_status()
            query = {'project_id': project}
            listing = f'chapters/{chapter}/canvases'
            total = 0
            for index in range(6):
                path = f'chapters/{chapter}/storyboard-drafts/{uuid4()}'
                edit = {'revision': 0, 'source_version': sha256(raw.encode()).hexdigest(), 'stage': 'configure',
                        'scenes': [{'id': 'rain', 'title': '下雨', 'span': {'start': 4, 'end': 7}}]}
                draft = (await client.put(path, params=query, json=edit)).raise_for_status().json()['data']
                revision = draft['revision']
                if index in (0, 4):
                    object_id = uuid4().hex
                    manual = {'revision': revision, 'scene_id': 'rain', 'scope': 'object', 'object_action': 'add',
                              'object_id': object_id, 'object_name': '红伞', 'object_kind': 'prop', 'choices': {object_id: None}}
                    results = await asyncio.gather(*[client.put(path + '/context', params=query, json=manual) for _ in range(2)])
                    assert sorted(result.status_code for result in results) == [200, 409]
                    accepted = next(result.json()['data'] for result in results if result.is_success)
                    revision = accepted['revision']
                    assert [item['name'] for item in accepted['contexts']['rain']['objects']] == ['红伞']
                generate = {'revision': revision, 'request_id': str(uuid4())}
                queued = (await client.post(path + '/generate', params=query, json=generate)).raise_for_status().json()['data']
                if not index:
                    replay = (await client.post(path + '/generate', params=query, json=generate)).raise_for_status().json()['data']
                    assert replay['canvas_id'] == queued['canvas_id']
                    assert replay['runs'] == queued['runs']
                for _ in range(120):
                    await worker.tick()
                    state = (await client.get(path, params=query)).raise_for_status().json()['data']
                    run = state['runs'][0]
                    if run['status'] in ('failed', 'succeeded'):
                        break
                    await asyncio.sleep(.05)
                assert run['review_status'] == 'passed', run
                payload = {'revision': revision, 'task_ids': [run['task_id']]}
                target = path + '/deliver'
                assert (await client.get(listing, params=query)).json()['data']['pagination']['total'] == total
                if index == 4:
                    obj = state['contexts']['rain']['objects'][0]
                    organize = path + '/object-organization'
                    request = {'revision': revision, 'request_id': str(uuid4()), 'members': {obj['id']: None}}
                    submissions = await asyncio.gather(*(client.post(organize, params=query, json=request) for _ in range(2)))
                    pending = [response.raise_for_status().json()['data']['organization_tasks'] for response in submissions]
                    assert len(pending[0]) == 1 and pending[0] == pending[1]
                    rename = path + '/story-names/' + obj['id']
                    renamed = await client.patch(rename, params=query, json={'revision': revision, 'name': '旧伞'})
                    approved = renamed.raise_for_status().json()['data']
                    assert approved['runs'] == state['runs']
                    assert (await client.post(target, params=query, json=payload)).status_code == 409
                    payload['revision'] = approved['revision']
                    change = {'revision': approved['revision'], 'name': '新伞'}
                    write, delivery = await asyncio.gather(client.patch(rename, params=query, json=change),
                                                         client.post(target, params=query, json=payload))
                    assert sorted([write.status_code, delivery.status_code]) == [200, 409]
                    if write.is_success:
                        payload['revision'] = write.json()['data']['revision']
                        delivery = await client.post(target, params=query, json=payload)
                    receipt = delivery.raise_for_status().json()['data']
                    assert receipt['canvas_id'] == state['canvas_id']
                    change['revision'] = payload['revision']
                    assert (await client.patch(rename, params=query, json=change)).status_code == 409
                    replay = await client.post(target, params=query, json=payload)
                    assert replay.raise_for_status().json()['data'] == receipt
                    doc = (await client.get('generation-canvases/' + state['canvas_id'], params=query)).json()['data']['document']
                    props = [card['name'] for card in doc['cards'] if card['type'] == 'content.prop']
                    assert props == ['新伞' if write.is_success else '旧伞']
                    # 已交付后才执行整理。旧窗口不能重启编辑，交付回执及画布保持不变。
                    status_url = 'http://test/api/v1/film/tasks/' + next(iter(pending[0])) + '/status'
                    for _ in range(100):
                        await worker.tick()
                        status = (await client.get(status_url)).raise_for_status().json()['data']['status']
                        if status in ('succeeded', 'cancelled', 'failed'):
                            break
                        await asyncio.sleep(.05)
                    assert status == 'succeeded'
                    assert (await client.post(organize, params=query, json=request)).status_code == 409
                    assert (await client.post(target, params=query, json=payload)).raise_for_status().json()['data'] == receipt
                    after = (await client.get('generation-canvases/' + state['canvas_id'], params=query)).json()['data']
                    assert after['document'] == doc
                    total += 1
                    assert (await client.get(listing, params=query)).json()['data']['pagination']['total'] == total
                    continue
                if index in (1, 2, 5):
                    accepted = {**payload, 'defer': True, 'canvas_id': state['canvas_id']}
                    change = {'revision': revision, 'scene_id': 'rain', 'note': '迟到修改'}
                    if index == 2:
                        (await client.put(path + '/context', params=query, json=change)).raise_for_status()
                        assert (await client.post(target, params=query, json=accepted)).status_code == 409
                        assert (await client.get(listing, params=query)).json()['data']['pagination']['total'] == total
                        continue
                    (await client.post(path + '/objects', params={
                        **query, 'scene_id': 'rain', 'request_id': str(uuid4())})).raise_for_status()
                    for _ in range(100):
                        await worker.tick()
                        review = (await client.get(path + '/cross-scene-objects', params=query)).raise_for_status().json()['data']
                        if review['items']:
                            break
                        await asyncio.sleep(.05)
                    item = review['items'][0]
                    key = item['candidate']['id']

                    if index == 5:
                        old, new = [{'X-Storyboard-Window': str(uuid4())} for _ in range(2)]

                        async def editor(window, action, epoch=None):
                            response = await client.post(path + '/editor', params=query, headers=window,
                                                         json={'action': action, 'epoch': epoch})
                            return response.raise_for_status().json()['data']

                        access = await editor(old, 'open')
                        discard = {'revision': revision, 'scene_id': 'rain', 'scope': 'object', 'object_action': 'discard',
                                   'object_task': item['task_id'], 'object_id': key, 'choices': {key: None}}
                        deleted = await client.put(path + '/context', params=query, headers=old, json=discard)
                        accepted['revision'] = deleted.raise_for_status().json()['data']['revision']
                        undo = {**discard, 'revision': accepted['revision'], 'object_action': 'undo_discard'}
                        assert (await editor(new, 'take', access['epoch']))['editable']
                        stale, restore, commit = await asyncio.gather(
                            client.post(target, params=query, headers=old, json=accepted),
                            client.put(path + '/context', params=query, headers=old, json=undo),
                            client.post(target, params=query, headers=new, json=accepted))
                        assert stale.status_code == restore.status_code == 409
                        commit.raise_for_status()
                        assert not (await editor(new, 'check'))['editable']
                        check = path + '/delivery-check'
                        late = await client.post(check, params=query, headers=old, json=accepted)
                        assert late.status_code == 409
                        pending = (await client.get(path, params=query)).raise_for_status().json()['data']
                        assert pending['delivering'] and not pending['verifying_delivery']
                        (await client.post(check, params=query, headers=new, json=accepted)).raise_for_status()
                        await worker.tick()
                        for window in (old, new):
                            assert not (await editor(window, 'open'))['editable']
                            assert (await client.put(path + '/context', params=query, headers=window, json=undo)).status_code == 409
                            replay = await client.post(target, params=query, headers=window, json=accepted)
                            assert replay.raise_for_status().json()['data']['canvas_id'] == state['canvas_id']
                        latest = (await client.get(path, params=query)).raise_for_status().json()['data']
                        assert latest['delivered'] and not latest['contexts']
                        total += 1
                        assert (await client.get(listing, params=query)).json()['data']['pagination']['total'] == total
                        continue

                    async def stage(version, description):
                        return await client.put(path + '/candidate-edits', params=query, json={
                            'revision': version, 'changes': {'rain': {'task_id': item['task_id'],
                                'items': {key: {'description': description}}}}})

                    staged = (await stage(revision, '未采用的雨景')).raise_for_status().json()['data']
                    accepted['revision'] = staged['revision']
                    assert (await client.post(target, params=query, json=accepted)).status_code == 409
                    accepted['discard_candidate_edits'] = ['other']
                    assert (await client.post(target, params=query, json=accepted)).status_code == 409
                    accepted['discard_candidate_edits'] = ['rain']
                    newer = (await stage(staged['revision'], '新补充')).raise_for_status().json()['data']
                    assert (await client.post(target, params=query, json=accepted)).status_code == 409
                    assert newer['candidate_edits']['rain']['items'][key]['description'] == '新补充'
                    accepted['revision'] = newer['revision']
                    wrong = {**accepted, 'canvas_id': uuid4().hex}
                    assert (await client.post(target, params=query, json=wrong)).status_code == 409
                    # 暂存先提交时，两个旧确认都必须失效。交付先受理时拒绝并发暂存。
                    async def submit():
                        return await client.post(target, params=query, json=accepted,
                                                 headers={'X-Storyboard-Window': str(uuid4())})

                    write, first, duplicate = await asyncio.gather(stage(newer['revision'], '并发暂存'), submit(), submit())
                    if write.is_success:
                        assert first.status_code == duplicate.status_code == 409
                        accepted['revision'] = write.json()['data']['revision']
                        first, duplicate = await asyncio.gather(submit(), submit())
                    else:
                        assert write.status_code == 409
                    assert sorted([first.status_code, duplicate.status_code]) == [200, 409]
                    check = path + '/delivery-check'
                    assert (await client.post(check, params=query, json=wrong)).status_code == 409
                    pending = (await client.post(check, params=query, json=accepted)).raise_for_status().json()['data']
                    assert not pending['verifying_delivery']
                    pending = (await client.get(path, params=query)).json()['data']
                    assert pending['delivering'] and not pending['delivered']
                    late = await client.post(path + '/cross-scene-objects', params=query, json={
                        'revision': pending['revision'], 'decisions': {key: {
                            'task_id': item['task_id'], 'story_id': key}}})
                    assert late.status_code == 409
                    locked = (await client.get(path, params=query)).raise_for_status().json()['data']
                    assert locked['revision'] == pending['revision']
                    assert locked['contexts'] == pending['contexts']
                    assert (await stage(accepted['revision'], '交付后迟到')).status_code == 409
                    assert (await client.put(path + '/context', params=query, json=change)).status_code == 409
                    assert (await client.post(target, params=query, json=accepted)).status_code == 409
                    await worker.tick()
                    latest = (await client.post(check, params=query, json=accepted)).raise_for_status().json()['data']
                    assert not latest['verifying_delivery']
                    # 已落库的首次回执即使响应未读，也能通过原请求重放。
                    await client.post(target, params=query, json=accepted)
                    receipts = [(await client.post(target, params=query, json=accepted)).raise_for_status().json()['data']
                                for _ in range(2)]
                    assert receipts[0] == receipts[1]
                    assert receipts[0]['canvas_id'] == state['canvas_id'] and receipts[0]['revision'] == 1
                    assert latest['delivered_tasks'] == {'rain': run['task_id']}
                    assert latest['delivered'] and latest['canvas_id'] == state['canvas_id']
                    doc = (await client.get('generation-canvases/' + state['canvas_id'], params=query)).json()['data']['document']
                    assert not latest['candidate_edits']
                    assert all(text not in json.dumps(doc, ensure_ascii=False) for text in ('新补充', '并发暂存'))
                    assert doc['storyboard']['scenes'][0]['task_id'] == run['task_id']
                    assert not any(card.get('text') == '迟到修改' for card in doc['cards'])
                    assert [card['text'] for card in doc['cards'] if card['type'] == 'content.basis'] == [raw]
                    assert set(doc['storyboard']['scenes'][0]['shot_ids']) == {
                        shot['shot_id'] for shot in doc['storyboard']['shots']}
                    assert len(doc['storyboard']['shots']) == 1
                    total += 1
                    continue
                if not index:
                    inputs = {'version': 0, 'descriptions': {run['task_id']: {'0': '未采用的描述'}},
                              'opinions': {}}
                    saved = (await client.put(path + '/temporary-edits', params=query, json={
                        'revision': revision, 'inputs': inputs})).raise_for_status().json()['data']
                    assert (await client.post(target, params=query, json=payload)).status_code == 409
                    payload['discard_edits_version'] = saved['version'] - 1
                    assert (await client.post(target, params=query, json=payload)).status_code == 409
                    payload['discard_edits_version'] = saved['version']
                    concurrent = client.post(target, params=query, json=payload)
                else:
                    concurrent = client.put(path + '/context', params=query, json={
                        'revision': revision, 'scene_id': 'rain', 'note': '调整说明'})
                first, second = await asyncio.gather(client.post(target, params=query, json=payload), concurrent)
                assert sorted([first.status_code, second.status_code]) == ([200, 409] if index else [200, 200])
                latest = (await client.get(path, params=query)).json()['data']
                formal = (await client.get(listing, params=query)).json()['data']
                assert latest['delivered'] == first.is_success
                total += int(first.is_success)
                assert formal['pagination']['total'] == total
                if first.is_success:
                    replay = (await client.post(target, params=query, json=payload)).raise_for_status().json()['data']
                    assert replay == first.json()['data']
                    if not index:
                        assert replay == second.json()['data']
                        # 只按重读得到的任务号恢复交付，不依赖首次响应里的画布标识。
                        recovered = {**payload, 'task_ids': list(latest['delivered_tasks'].values())}
                        receipt = (await client.post(target, params=query, json=recovered)).raise_for_status().json()['data']
                        listing_after = (await client.get(listing, params=query)).raise_for_status().json()['data']
                        assert receipt == replay
                        assert [item['id'] for item in listing_after['items']] == [receipt['canvas_id']]
                        assert latest['delivered_tasks'] == {'rain': queued['runs'][0]['task_id']}
                        assert len(state['contexts']['rain']['objects']) == len(state['runs']) == 1
                    assert replay['canvas_id'] == state['canvas_id']
                    doc = (await client.get('generation-canvases/' + state['canvas_id'], params=query)).json()['data']['document']
                    assert [card['text'] for card in doc['cards'] if card['type'] == 'content.basis'] == [raw]
                    assert doc['storyboard']['scenes'][0]['task_id'] == run['task_id']
                    if not index:
                        assert len(doc['storyboard']['objects']) == len(doc['storyboard']['shots']) == 1
                else:
                    assert (await client.post(target, params=query, json=payload)).status_code == 409
    finally:
        app.dependency_overrides.pop(get_db, None)
        await asyncio.to_thread(worker.text_pool.shutdown, wait=True)
        await engine.dispose()


@pytest.mark.integration
@pytest.mark.asyncio
@pytest.mark.parametrize('action', ['edit', 'restart', 'move', 'confirm', 'delete', 'note', 'replace', 'divide', 'deduplicate', 'split'])
async def test_late_organization_rechecks_each_member(monkeypatch, action):
    """乱序完成后重试整理，保留手改，失败场补提时复用其余成员的归属。"""
    import json
    from threading import Event
    from app import task_worker

    restart = action == 'restart'
    release_first, release_group = Event(), Event()
    previews = []
    calls = []
    parts = ['林甲是林渡，左眉有疤。', '林乙是林渡，左眉有疤。', '林丙是林渡，左眉有疤。', '林丁见林乙林丙，左眉有疤。']

    def respond(messages):
        args = json.loads(messages[1]['content'])
        # 首判遗漏全部成员，暂停第二轮，交错操作后再让修正结果到达。
        if args.get('organization_members') and len(calls) == 1:
            previews.append(args['organization_members'])
            return '{"groups":[]}'
        if members := args.get('organization_members') or args.get('organization_repair', {}).get('members'):
            calls.append(members)
            if len(calls) == 1:
                return None
            assert release_group.wait(15)
            result = {'groups': [{'members': [item['id'] for item in members if action == 'replace' or item['name'] != '林甲' or len(calls) <= (3 if restart else 2)],
                                  'formal_name': '林渡', 'evidence': '左眉有疤', 'description': '左眉有疤'}]}
            group = result['groups'][0]
            if action in ('split', 'edit', 'restart') and len(calls) == (3 if restart else 2):
                # A 的编辑会使含 A 的共同提议整体失效。B、C 用独立且有双方依据的提议。
                group['members'] = [item['id'] for item in members if item['scene'] in ('b', 'c')]
                result['decisions'] = [dict(member=item['id'], outcome='independent', evidence=item['excerpt'])
                                       for item in members if item['scene'] == 'a']
            included = [item for item in members if item['id'] in group['members']]
            group['links'] = [
                dict(left=left['id'], right=right['id'], basis='identity',
                     left_quote=left['excerpt'], right_quote=right['excerpt'])
                for index, left in enumerate(included) for right in included[index + 1:]]
            if action == 'split':
                group.pop('description')
                if len(calls) > 2:
                    left, right = [item for item in members if item['scene'] in ('b', 'c')]
                    group.update(members=[left['id'], right['id']], split_members=[right['id']],
                                 counter_scene='d', counter_quote='林丁见林乙林丙', links=[{
                                     'left': left['id'], 'right': right['id'], 'basis': 'continuity',
                                     'left_quote': left['excerpt'], 'right_quote': right['excerpt']}])
                    result['decisions'] = [{'member': item['id'], 'outcome': 'independent', 'evidence': item['excerpt']}
                                           for item in members if item['scene'] in ('a', 'd')]
            if action == 'deduplicate':
                anchor = next(item for item in members if item['name'] == '林甲')
                result['groups'][0]['links'] = [
                    {'left': anchor['id'], 'right': other['id'], 'left_quote': anchor['excerpt'],
                     'right_quote': other['excerpt'], 'basis': 'duplicate' if other['scene'] == 'a' else 'action'}
                    for other in members if other != anchor]
        else:
            text = args['script_text']
            if text == parts[0]:
                assert release_first.wait(15)
            if text == parts[-1] and not calls:
                return None
            result = {'objects': [{'name': text[:2], 'kind': 'character', 'excerpt': text,
                                   'description': '左眉有疤，' + text[:2]}]}
            if text == parts[0] and action == 'deduplicate':
                result['objects'].append({'name': '伤疤男子', 'kind': 'character', 'excerpt': '左眉有疤。',
                                          'description': '林甲的别称'})
        return json.dumps(result)

    _serve_text(monkeypatch, respond)
    engine = create_async_engine(isolated_database_url())
    sessions = async_sessionmaker(engine, expire_on_commit=False)

    async def database():
        async with sessions.begin() as session:
            yield session

    project, chapter = uuid4().hex, uuid4().hex
    app.dependency_overrides[get_db] = database
    worker = task_worker.TaskWorker(sessions)
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test/api/v1/studio/') as client, _default_model(client, bounded=True):
            (await client.post('projects', json={'id': project, 'name': project, 'style': '真人都市'})).raise_for_status()
            raw = ''.join(parts)
            edges = [len(''.join(parts[:i])) for i in range(5)]
            (await client.post('chapters', json={'id': chapter, 'project_id': project, 'title': '小雨',
                                                 'index': 1, 'raw_text': raw})).raise_for_status()
            query = {'project_id': project}
            path = f'chapters/{chapter}/storyboard-drafts/{uuid4()}'
            edit = {'revision': 0, 'source_version': sha256(raw.encode()).hexdigest(), 'stage': 'configure',
                    'scenes': [{'id': key, 'title': key, 'span': {'start': edges[i], 'end': edges[i + 1]}}
                               for i, key in enumerate('abcd')]}
            (await client.put(path, params=query, json=edit)).raise_for_status()

            client.headers['X-Storyboard-Window'] = str(uuid4())
            (await client.post(path + '/editor', params=query, json={'action': 'open'})).raise_for_status()

            async def read(suffix=''):
                return (await client.get(path + suffix, params=query)).raise_for_status().json()['data']

            async def until(done):
                for _ in range(100):
                    await worker.tick()
                    state = await read()
                    if done(state):
                        return state
                    await asyncio.sleep(.05)
                pytest.fail(str((state['object_task_statuses'], state['organization_tasks'], len(calls))))

            async def batch(targets):
                body = {'revision': (await read())['revision'], 'request_id': str(uuid4()), 'targets': targets}
                for _ in range(2):
                    (await client.post(path + '/object-batch', params=query, json=body)).raise_for_status()

            await batch(dict.fromkeys('abcd'))
            early = await until(lambda r: r['object_task_statuses']['b'] == 'succeeded')
            assert early['object_task_statuses']['a'] != 'succeeded' and not calls
            release_first.set()
            failed = await until(lambda r: 'failed' in r['organization_tasks'].values())
            task, = failed['organization_tasks']
            retry = path + '/object-organization/' + task + '/retry'
            for response in await asyncio.gather(*(client.post(retry, params=query, json={}) for _ in range(2))):
                response.raise_for_status()
            pending = await until(lambda _: len(calls) == 2)
            if restart:
                from app.services.task_service import TaskService

                interrupted, = pending['organization_tasks']
                jobs = list(worker.jobs.values())
                for job in jobs:
                    job.cancel()
                await asyncio.gather(*jobs, return_exceptions=True)
                worker.text_pool.shutdown(wait=False)
                worker = task_worker.TaskWorker(sessions)
                async with sessions.begin() as db:
                    await TaskService(db).interrupt_previous_workers(worker_id=worker.worker_id)
                await until(lambda r: r['organization_tasks'].get(interrupted) == 'failed')
                result_url = f'http://test/api/v1/film/tasks/{interrupted}/result'
                for _ in range(2):
                    result = (await client.get(result_url)).raise_for_status().json()['data']
                    assert '重复计费' in result['error']
                    assert sum(stage['requests'] for stage in result['usage']['stages'].values()) == 2
                    await worker.tick()
                assert len(calls) == 2
                retry = path + '/object-organization/' + interrupted + '/retry'
                assert (await client.post(retry, params=query, json={})).status_code == 409
                consent = dict(query, accept_duplicate_for_task_id=interrupted)
                (await client.post(retry, params=consent, json={})).raise_for_status()
                pending = await until(lambda _: len(calls) == 3)
            assert len(previews) == 1
            edited = next(item for item in calls[-1] if item['name'] == '林甲')
            member_id = edited['id']
            source = pending['object_task_ids']['a']
            version = pending['revision']
            if action not in ('edit', 'restart', 'split'):
                if action in ('move', 'confirm'):
                    decision = {'task_id': source, 'story_id': member_id}
                    body = {'revision': version, 'decisions': {member_id: decision}}
                    if action == 'move':
                        body.update(decisions={}, group_names={'new:manual': '另一人'},
                                    group_changes={member_id: {**decision, 'story_id': 'new:manual'}})
                    (await client.post(path + '/cross-scene-objects', params=query, json=body)).raise_for_status()
                elif action == 'deduplicate':
                    alias = next(item['id'] for item in calls[-1] if item['name'] == '伤疤男子')
                    (await client.put(path + '/candidate-edits', params=query, json={
                        'revision': version, 'changes': {'a': {'task_id': source,
                            'items': {alias: {'description': '人工核实另一人'}}}}})).raise_for_status()
                elif action == 'divide':
                    (await client.put(path, params=query, json={**edit, 'revision': version,
                        'scenes': edit['scenes'][1:]})).raise_for_status()
                elif action == 'replace':
                    await batch({'a': source})
                else:
                    change = {'revision': version, 'scene_id': 'a'}
                    if action == 'delete':
                        change.update(scope='object', object_action='discard', object_task=source,
                                      object_id=member_id, choices={member_id: None})
                    else:
                        change.update(scope='shared_notes', shooting_notes=[{
                            'id': uuid4().hex, 'text': '林甲与林乙不是同一人', 'choice': 'adopt', 'scope': {'start': 0, 'end': 3}}])
                    (await client.put(path + '/context', params=query, json=change)).raise_for_status()
                release_group.set()
                # 等待提取期间整理列表暂时为空，此时概览仍显示上一版候选。
                complete = await until(lambda r: not r['organization_tasks'] and (
                    action != 'replace' or (r['object_task_statuses'].get('a') == 'succeeded' and len(calls) >= 3)))
                overview = await read('/cross-scene-objects')
                rows = {row['scene_id']: row for row in overview['items']}
                if action == 'deduplicate':
                    preserved = {row['candidate']['id']: row['candidate'] for row in overview['items'] if row['scene_id'] == 'a'}
                    assert set(preserved) == {member_id, alias}
                    assert preserved[alias]['description'] == '人工核实另一人'
                    assert not complete['contexts'].get('a', {}).get('merged_sources')
                    return
                assert len(rows) == len(overview['items'])
                if action in ('divide', 'delete'):
                    assert set(rows) == {'b', 'c'}
                elif action == 'replace':
                    assert rows['a']['task_id'] == complete['object_task_ids']['a'] != source
                elif action == 'move':
                    assert complete['story_names'][rows['a']['story_id']] == '另一人'
                else:
                    assert rows['a']['adopted'] == (action == 'confirm')
                    assert (rows['a']['story_id'] or member_id) == member_id
                    if action == 'note':
                        assert complete['shooting_notes'][0]['text'] == '林甲与林乙不是同一人'
                (await client.post(retry, params=query, json={})).raise_for_status()
                await worker.tick()
                assert (await read('/cross-scene-objects'))['items'] == overview['items']
                assert len(calls) == (3 if action == 'replace' else 2)
                return
            (await client.put(path + '/candidate-edits', params=query, json={
                'revision': pending['revision'], 'changes': {'a': {'task_id': pending['object_task_ids']['a'],
                    'items': {edited['id']: {'description': '人工保留'}}}}})).raise_for_status()
            release_group.set()
            grouped = await until(lambda r: not r['organization_tasks'])
            rows = {item['scene_id']: item for item in (await read('/cross-scene-objects'))['items']}
            assert rows['a']['candidate']['description'] == '人工保留'
            story = rows['b']['story_id'] or rows['b']['candidate']['id']
            assert story == rows['c']['story_id'] and story != rows['a']['story_id']
            if action != 'split':
                assert grouped['appearances'][story]['default']['description'] == '左眉有疤'
            await batch({'d': failed['object_task_ids']['d']})
            final = await until(lambda r: not r['organization_tasks'] and r['object_task_statuses']['d'] == 'succeeded')
            assert len(calls) == 3 + restart
            rows = {item['scene_id']: item for item in (await read('/cross-scene-objects'))['items']}
            assert rows['a']['candidate']['description'] == '人工保留'
            stories = {rows[k]['story_id'] or rows[k]['candidate']['id'] for k in 'bcd'}
            if action == 'split':
                assert len(stories) == 3 and story in stories
                assert set(final['story_names'].values()) == {'林乙', '林丙'}
            else:
                assert final['appearances'] == grouped['appearances']
                assert final['story_names'] == grouped['story_names']
                assert stories == {story}
    finally:
        release_first.set()
        release_group.set()
        app.dependency_overrides.pop(get_db, None)
        await asyncio.to_thread(worker.text_pool.shutdown, wait=True)
        await engine.dispose()


@pytest.mark.integration
@pytest.mark.asyncio
async def test_candidate_edits_follow_window_revision_and_extraction(monkeypatch, image_storage):
    """候选暂存不提前采用，过期窗口、修订或批次均不能覆盖已确认内容。"""
    import json
    from threading import Event
    from app import task_worker

    started, release, fail = Event(), Event(), Event()
    release.set()
    appearances = []

    def respond(messages):
        started.set()
        assert release.wait(15)
        if fail.is_set():
            return None
        result = ('{"objects":[{"name":"小雨","kind":"character","excerpt":"小雨。","description":"蓝衣"},'
                  '{"name":"雨","kind":"prop","excerpt":"雨。","description":"落雨"}]}')
        if appearances:
            result = json.dumps({'objects': [
                {'kind': 'character', 'name': '小雨', 'excerpt': '小雨。', 'local_group': 'rain',
                 'appearance_kind': 'age', 'appearance_name': label, 'description': label + '蓝衣'}
                for label in appearances]})
        return result

    _serve_text(monkeypatch, respond)
    engine = create_async_engine(isolated_database_url())
    sessions = async_sessionmaker(engine, expire_on_commit=False)

    async def database():
        async with sessions.begin() as session:
            yield session

    project, chapter = uuid4().hex, uuid4().hex
    app.dependency_overrides[get_db] = database
    worker = task_worker.TaskWorker(sessions)
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test/api/v1/studio/') as client, _default_model(client, bounded=True):
            (await client.post('projects', json={'id': project, 'name': project, 'style': '真人都市'})).raise_for_status()
            raw = '小雨。小雨。'
            (await client.post('chapters', json={'id': chapter, 'project_id': project, 'title': '小雨',
                                                 'index': 1, 'raw_text': raw})).raise_for_status()
            query = {'project_id': project}
            path = f'chapters/{chapter}/storyboard-drafts/{uuid4()}'
            edit = {'revision': 0, 'source_version': sha256(raw.encode()).hexdigest(), 'stage': 'configure',
                    'scenes': [{'id': key, 'title': key, 'span': {'start': i * 3, 'end': i * 3 + 3}}
                               for i, key in enumerate(['a', 'b'])]}
            (await client.put(path, params=query, json=edit)).raise_for_status()
            other = f'chapters/{chapter}/storyboard-drafts/{uuid4()}'
            (await client.put(other, params=query, json=edit)).raise_for_status()
            old, new = [{'X-Storyboard-Window': str(uuid4())} for _ in range(2)]
            opened = await client.post(path + '/editor', params=query, headers=old, json={'action': 'open'})

            async def read():
                return (await client.get(path, params=query)).raise_for_status().json()['data']

            async def extract(window, scene='a', **confirmation):
                (await client.post(path + '/objects', headers=window, params={
                    **query, **confirmation, 'scene_id': scene, 'request_id': str(uuid4())})).raise_for_status()
                for _ in range(100):
                    await worker.tick()
                    state = await read()
                    if (state['object_task_statuses'][scene] == 'succeeded'
                            and 'running' not in state['organization_tasks'].values()):
                        return state['object_task_ids'][scene]
                    await asyncio.sleep(.05)
                pytest.fail('提取未完成')

            task = await extract(old)
            late = await client.post(f'http://test/api/v1/film/tasks/{task}/cancel', json={})
            assert late.raise_for_status().json()['data']['status'] == 'succeeded'
            original = await read()
            assert original['object_task_ids']['a'] == task and original['object_task_statuses']['a'] == 'succeeded'
            review = (await client.get(path + '/cross-scene-objects', params=query)).raise_for_status().json()['data']
            key = review['items'][0]['candidate']['id']

            async def stage(window, revision, batch, **fields):
                return await client.put(path + '/candidate-edits', params=query, headers=window, json={
                    'revision': revision, 'changes': {'a': {'task_id': batch, 'items': {key: fields}}}})

            rev = original['revision']
            (await stage(old, rev, task, selected=False)).raise_for_status()
            assert (await read())['revision'] == rev
            take = {'action': 'take', 'epoch': opened.raise_for_status().json()['data']['epoch']}
            (await client.post(path + '/editor', params=query, headers=new, json=take)).raise_for_status()
            stale, current = await asyncio.gather(stage(old, rev, task, name='旧窗口'), stage(new, rev, task, name='雨儿'))
            assert stale.status_code == 409
            current.raise_for_status()
            restored = await read()
            item = restored['candidate_edits']['a']['items'][key]
            assert item['name'] == '雨儿' and item['selected'] is False
            assert set(restored['candidate_edits']) == {'a'}
            assert not (await client.get(other, params=query)).json()['data']['candidate_edits']
            assert restored['contexts'] == original['contexts']
            assert (await stage(new, rev, task, name='旧修订')).status_code == 409
            params = {**query, 'scene_id': 'a', 'request_id': str(uuid4())}
            assert (await client.post(path + '/objects', headers=new, params=params)).status_code == 409
            replacement = {'revision': restored['revision'], 'request_id': str(uuid4()), 'targets': {'a': task}}
            assert (await client.post(path + '/object-batch', params=query, headers=new, json=replacement)).status_code == 409
            lost = {**edit, 'revision': restored['revision'], 'scenes': edit['scenes'][1:]}
            assert (await client.put(path, params=query, headers=new, json=lost)).status_code == 409
            assert (await read())['candidate_edits'] == restored['candidate_edits']

            # 已确认重提正在调用外部模型，取消后到达的结果不能覆盖后续修订。
            started.clear()
            release.clear()
            params['discard_candidate_revision'] = restored['revision']
            (await client.post(path + '/objects', headers=new, params=params)).raise_for_status()
            await worker.tick()
            assert await asyncio.to_thread(started.wait, 5)
            running = (await read())['object_task_ids']['a']
            assert (await stage(new, restored['revision'], task, name='旧候选')).status_code == 409
            task_path = f'http://test/api/v1/film/tasks/{running}'
            cancellations = await asyncio.gather(*(client.post(task_path + '/cancel', json={}) for _ in range(2)))
            for response in cancellations:
                receipt = response.raise_for_status().json()['data']
                assert receipt['task_id'] == running and receipt['cancel_requested']
            intent = (await client.get(task_path + '/status')).raise_for_status().json()['data']
            assert intent['cancel_requested'] and intent['status'] == 'running'
            rename = {'expected_revision': restored['revision'], 'name': '保留这份修订'}
            (await client.patch(path + '/name', params=query, headers=new, json=rename)).raise_for_status()
            release.set()
            for _ in range(100):
                await worker.tick()
                cancelled = await read()
                if cancelled['object_task_statuses']['a'] == 'cancelled':
                    break
                await asyncio.sleep(.05)
            assert cancelled['object_task_statuses']['a'] == 'cancelled'
            assert cancelled['object_task_ids']['a'] == running
            replay = (await client.post(task_path + '/cancel', json={})).raise_for_status().json()['data']
            assert replay['status'] == 'cancelled' and replay['task_id'] == running
            assert cancelled['candidate_edits'] == restored['candidate_edits']
            assert cancelled['name'] == '保留这份修订'
            (await stage(new, cancelled['revision'], task, name='雨儿新装', story_id=key, appearance_name='雨天', reference_changed=True)).raise_for_status()
            assert (await client.post(path + '/objects', headers=new,
                                      params={**params, 'request_id': str(uuid4())})).status_code == 409
            restored = await read()
            assert restored['candidate_edits']['a']['items'][key]['name'] == '雨儿新装'
            fail.set()
            retry = {**params, 'request_id': str(uuid4()), 'discard_candidate_revision': restored['revision']}
            first, repeat = await asyncio.gather(*[
                client.post(path + '/objects', headers=new, params=retry) for _ in range(2)])
            assert first.raise_for_status().json()['data']['task_id'] == repeat.raise_for_status().json()['data']['task_id']
            for _ in range(100):
                await worker.tick()
                failed = await read()
                if failed['object_task_statuses']['a'] == 'failed':
                    break
                await asyncio.sleep(.05)
            assert failed['object_task_statuses']['a'] == 'failed'
            assert failed['candidate_edits'] == restored['candidate_edits']
            fail.clear()
            # 自动暂存与重提同修订交错。唯一匹配时保留人工值，过期请求不能覆盖它。
            accepted, editing = await asyncio.gather(
                client.post(path + '/objects', headers=new, params={**retry, 'request_id': str(uuid4())}),
                stage(new, restored['revision'], task, description='旧输入'))
            assert sorted([accepted.status_code, editing.status_code]) == [200, 409]
            restored = await read()
            if editing.is_success:
                latest = await extract(new, discard_candidate_revision=restored['revision'])
            else:
                latest = accepted.json()['data']['task_id']
                for _ in range(100):
                    await worker.tick()
                    if (await read())['object_task_statuses']['a'] == 'succeeded':
                        break
                    await asyncio.sleep(.05)
            assert (await stage(new, restored['revision'], task, name='旧批次')).status_code == 409
            carried = (await read())['candidate_edits']['a']
            assert carried['task_id'] == latest
            assert carried['items'][key]['story_id'] == key
            assert carried['items'][key]['name'] == '雨儿新装'
            assert carried['items'][key]['description'] == ('旧输入' if editing.is_success else None)
            assert carried['items'][key]['reference_changed']
            assert carried['items'][key]['appearance_id'] == restored['candidate_edits']['a']['items'][key]['appearance_id']
            assert not carried['items'][key]['selected']
            (await stage(new, restored['revision'], latest, name='雨儿', description='红衣')).raise_for_status()
            revision = (await read())['revision']
            adopt = {'revision': revision, 'scope': 'object', 'scene_id': 'a', 'object_id': key,
                     'object_task': latest, 'object_action': 'adopt', 'choices': {key: None}}
            accepted, competing = await asyncio.gather(
                client.put(path + '/context', params=query, headers=new, json=adopt),
                stage(new, revision, latest, name='并发修改'))
            assert sorted([accepted.status_code, competing.status_code]) == [200, 409]
            if competing.is_success:
                adopt['revision'] = (await read())['revision']
                (await client.put(path + '/context', params=query, headers=new, json=adopt)).raise_for_status()
            final = await read()
            obj = final['contexts']['a']['objects'][0]
            assert obj['name'] == ('并发修改' if competing.is_success else '雨儿')
            assert obj['description'] == '红衣'
            assert not final['candidate_edits']
            assert (await stage(new, final['revision'], latest, name='已处理')).status_code == 409

            # 当前批次放弃剩余项后，用旧批次补交也不能替换保留的正式对象。
            discard = {'scope': 'references', 'scene_id': 'a', 'object_action': 'discard',
                       'object_task': latest, 'revision': final['revision']}
            (await client.put(path + '/context', params=query, headers=new, json=discard)).raise_for_status()
            kept = await read()
            assert kept['contexts']['a']['objects'] == [obj]
            assert kept['object_review_states']['a'] == 'reviewed'
            assert (await stage(new, kept['revision'], task, name='迟到')).status_code == 409

            # 外部模型仍未返回时跳过本场，随后模型成功也不能复活待采用对象。
            started.clear()
            release.clear()
            (await client.post(path + '/objects', headers=new, params={
                **query, 'scene_id': 'a', 'request_id': str(uuid4())})).raise_for_status()
            await worker.tick()
            assert await asyncio.to_thread(started.wait, 5)
            active = await read()
            skip = {'scope': 'references', 'scene_id': 'a', 'object_action': 'skip', 'revision': active['revision']}
            (await client.put(path + '/context', params=query, headers=new, json=skip)).raise_for_status()
            release.set()
            for _ in range(100):
                await worker.tick()
                skipped = await read()
                if skipped['object_task_statuses']['a'] == 'succeeded':
                    break
                await asyncio.sleep(.05)
            assert skipped['object_task_ids']['a'] == active['object_task_ids']['a']
            assert skipped['object_task_statuses']['a'] == 'succeeded'
            assert skipped['contexts']['a']['skipped_objects'] and not skipped['contexts']['a']['objects']
            assert skipped['object_review_states']['a'] == 'reviewed'
            assert not (await client.get(path + '/objects', params={**query, 'scene_id': 'a'})).raise_for_status().json()['data']['candidates']

            # 旧批次明确跳过后，重提再逐个删除不能替本轮做出跳过决定。
            rediscovered = await extract(new)
            recovered = (await client.get(path + '/objects', params={**query, 'scene_id': 'a'})).raise_for_status().json()['data']
            assert len(recovered['candidates']) == 2
            for member in recovered['candidates']:
                (await client.put(path + '/context', params=query, headers=new, json={
                    'revision': (await read())['revision'], 'scene_id': 'a', 'scope': 'object',
                    'object_action': 'discard', 'object_task': rediscovered, 'object_id': member['id'],
                    'choices': {member['id']: None}})).raise_for_status()
            assert not (await read())['contexts']['a']['skipped_objects']

            async def change_candidate(window, action, revision, source, identity):
                return await client.put(path + '/context', params=query, headers=window, json={
                    'revision': revision, 'scene_id': 'a', 'scope': 'object', 'object_action': action,
                    'object_task': source, 'object_id': identity, 'choices': {identity: None}})

            last = member['id']
            rev = (await read())['revision']
            undo = await change_candidate(new, 'undo_discard', rev, rediscovered, last)
            assert undo.status_code == 200, undo.text
            restored = (await client.get(path + '/objects', params={**query, 'scene_id': 'a'})).raise_for_status().json()['data']
            assert restored['candidates'] == [member]
            (await change_candidate(new, 'discard', rev + 1, rediscovered, last)).raise_for_status()
            replacement = await extract(new)
            assert (await change_candidate(new, 'undo_discard', rev + 2, rediscovered, last)).status_code == 409
            assert (await change_candidate(new, 'discard', rev + 2, replacement, last)).status_code == 409
            assert not (await client.get(path + '/objects', params={**query, 'scene_id': 'a'})).json()['data']['candidates']
            (await client.put(path + '/context', params=query, headers=new, json={
                'revision': rev + 2, 'scene_id': 'a', 'scope': 'allow_rediscovery'})).raise_for_status()
            replacement = await extract(new)
            rev = (await read())['revision']
            (await change_candidate(new, 'discard', rev, replacement, last)).raise_for_status()
            access = (await client.post(path + '/editor', params=query, headers=old, json={'action': 'check'})).json()['data']
            (await client.post(path + '/editor', params=query, headers=old,
                               json={'action': 'take', 'epoch': access['epoch']})).raise_for_status()
            for window in (new, old):
                assert (await change_candidate(window, 'undo_discard', rev + 1, replacement, last)).status_code == 409
            assert (await read())['revision'] == rev + 1

            # 同名整组来自独立提取批次。换批或移组后不得只写入范围中仍有效的那一场。
            path = f'chapters/{chapter}/storyboard-drafts/{uuid4()}'
            (await client.put(path, params=query, json=edit)).raise_for_status()
            (await client.post(path + '/editor', params=query, headers=old, json={'action': 'open'})).raise_for_status()
            await extract(old)
            await extract(old, 'b')

            async def group_review():
                response = await client.get(path + '/cross-scene-objects', params=query)
                return response.raise_for_status().json()['data']

            def group_changes(snapshot, kind='character'):
                members = [row for row in snapshot['items'] if row['candidate']['kind'] == kind]
                return {row['scene_id']: {'task_id': row['task_id'], 'items': {
                    row['candidate']['id']: {'story_id': members[0]['candidate']['id']}}} for row in members}

            async def confirm_group(version, changes, window=old):
                return await client.put(path + '/candidate-edits', params=query, headers=window, json={
                    'revision': version, 'changes': changes})

            before = await group_review()
            stale_group = group_changes(before)
            await extract(old, 'b')
            latest = await group_review()
            version = latest['revision']
            assert (await confirm_group(before['revision'], stale_group)).status_code == 409
            assert (await confirm_group(version, stale_group)).status_code == 409
            assert not (await read())['candidate_edits']
            assert await group_review() == latest
            changes = group_changes(latest)
            own = next(iter(changes['b']['items']))
            separate = {'b': {'task_id': changes['b']['task_id'], 'items': {own: {'story_id': own}}}}
            confirmed, moved = await asyncio.gather(confirm_group(version, changes), confirm_group(version, separate))
            assert sorted([confirmed.status_code, moved.status_code]) == [200, 409]
            winner = changes if confirmed.is_success else separate
            saved = await read()
            assert saved['revision'] == version + 1
            assert set(saved['candidate_edits']) == set(winner)
            assert (await confirm_group(version, changes)).status_code == 409
            assert await read() == saved
            for row in (await group_review())['items']:
                patch = winner.get(row['scene_id'], {}).get('items', {}).get(row['candidate']['id'])
                if patch:
                    assert row['story_id'] == patch['story_id']
                assert not row['adopted']

            # 从候选编辑共享形象的同时，另一个窗口内请求修改该候选本场描述。
            grouped = (await confirm_group(saved['revision'], changes)).raise_for_status().json()['data']
            first = next(iter(changes['a']['items']))
            adopted = await client.post(path + '/cross-scene-objects', params=query, headers=old, json={
                'revision': grouped['revision'], 'decisions': {first: {
                    'task_id': changes['a']['task_id'], 'story_id': first}}})
            baseline = adopted.raise_for_status().json()['data']
            shared = {'revision': baseline['revision'], 'decisions': {}, 'expected_impact': {},
                      'shared_descriptions': [{'story_id': first, 'member_id': own, 'appearance_id': 'default',
                                               'task_id': changes['b']['task_id'], 'description': '深色短发'}]}
            local = {'b': {'task_id': changes['b']['task_id'], 'items': {own: {'description': '戴着帽子'}}}}
            common, single = await asyncio.gather(
                client.post(path + '/cross-scene-objects', params=query, headers=old, json=shared),
                confirm_group(baseline['revision'], local))
            assert sorted([common.status_code, single.status_code]) == [200, 409]
            result = await read()
            assert result['contexts'] == baseline['contexts']
            assert result['revision'] == baseline['revision'] + 1
            assert result['appearances'].get(first, {}).get('default', {}).get('description') == (
                '深色短发' if common.is_success else None)
            assert result['candidate_edits']['b']['items'][own].get('description') == (
                '戴着帽子' if single.is_success else None)

            if single.is_success:
                shared['revision'] = result['revision']
                response = await client.post(path + '/cross-scene-objects', params=query, headers=old, json=shared)
                assert response.raise_for_status().json()['data']['appearances'][first]['default']['description'] == '深色短发'
            replay = await client.post(path + '/cross-scene-objects', params=query, headers=old, json=shared)
            assert replay.raise_for_status().json()['data']['revision'] == shared['revision'] + 1
            shared['shared_descriptions'][0]['description'] = '迟到的修改'
            stale = await client.post(path + '/cross-scene-objects', params=query, headers=old, json=shared)
            assert stale.status_code == 409
            current = await read()
            assert current['appearances'][first]['default']['description'] == '深色短发'
            assert current['candidate_edits'] == result['candidate_edits']

            # 批量只提交最初核对的成员。每次在读取范围和提交之间交错一次公开操作。
            path = f'chapters/{chapter}/storyboard-drafts/{uuid4()}'
            (await client.put(path, params=query, json=edit)).raise_for_status()
            (await client.post(path + '/editor', params=query, headers=old, json={'action': 'open'})).raise_for_status()
            await extract(old)
            await extract(old, 'b')

            def batch_body(snapshot):
                return {'revision': snapshot['revision'], 'decisions': {
                    row['candidate']['id']: {'task_id': row['task_id'], 'story_id': row['story_id'] or row['candidate']['id']}
                    for row in snapshot['items'] if row['candidate']['kind'] == 'character' and not row['adopted']}}

            async def submit_batch(body):
                return await client.post(path + '/cross-scene-objects', params=query, headers=old, json=body)

            async def context_edit(body):
                return await client.put(path + '/context', params=query, headers=old, json=body)

            for operation in ('add', 'move', 'discard', 'extract'):
                snapshot = await group_review()
                body = batch_body(snapshot)
                assert len(body['decisions']) == 2
                changes = group_changes(snapshot)
                if operation == 'add':
                    (await context_edit({'revision': snapshot['revision'], 'scene_id': 'b', 'scope': 'object',
                        'object_action': 'add', 'object_kind': 'prop', 'object_id': 'manual',
                        'object_name': '纸伞', 'choices': {'manual': None}})).raise_for_status()
                elif operation == 'move':
                    (await confirm_group(snapshot['revision'], changes)).raise_for_status()
                elif operation == 'discard':
                    target = next(item for item in snapshot['items'] if item['scene_id'] == 'a' and not item['adopted']
                                  and item['candidate']['kind'] == 'prop')
                    dropped = target['candidate']['id']
                    (await context_edit({'revision': snapshot['revision'], 'scene_id': 'a', 'scope': 'object',
                        'object_action': 'discard', 'object_id': dropped, 'object_task': target['task_id'],
                        'choices': {dropped: None}})).raise_for_status()
                else:
                    await extract(old, 'a', discard_candidate_revision=snapshot['revision'])
                after = await read()
                assert (await submit_batch(body)).status_code == 409
                assert await read() == after
            aligned = await group_review()
            body = batch_body(aligned)
            replies = await asyncio.gather(submit_batch(body), submit_batch(body))
            confirmed = await read()
            for reply in replies:
                assert reply.raise_for_status().json()['data'] == confirmed
            assert confirmed['revision'] == aligned['revision'] + 1
            assert confirmed['runs'] == after['runs'] and confirmed['waiting_scene_ids'] == after['waiting_scene_ids']
            assert confirmed['contexts']['b']['objects'][0] == after['contexts']['b']['objects'][0]
            pending = next(item for item in (await group_review())['items'] if item['scene_id'] == 'b' and not item['adopted'])
            pending_id = pending['candidate']['id']
            local = {'scope': 'references', 'scene_id': 'b', 'object_action': 'adopt', 'revision': confirmed['revision'],
                     'object_task': pending['task_id'], 'choices': {pending_id: None}, 'story_ids': {pending_id: pending_id}}
            replies = await asyncio.gather(context_edit(local), context_edit(local))
            final = await read()
            for reply in replies:
                assert reply.raise_for_status().json()['data'] == final
            assert final['revision'] == confirmed['revision'] + 1
            assert final['contexts']['a'] == confirmed['contexts']['a']
            assert sum(obj['id'] == pending_id for obj in final['contexts']['b']['objects']) == 1
            assert (await submit_batch(body)).status_code == 409
            assert await read() == final

            # 整组删除锁内按全部来源复核，即便拿到新修订也不能删除已移出成员。
            path = f'chapters/{chapter}/storyboard-drafts/{uuid4()}'
            (await client.put(path, params=query, json=edit)).raise_for_status()
            (await client.post(path + '/editor', params=query, headers=old, json={'action': 'open'})).raise_for_status()
            await extract(old)
            await extract(old, 'b')
            initial = await group_review()
            people = group_changes(initial)
            props = group_changes(initial, 'prop')
            first = next(iter(people['a']['items']))
            other_id = next(iter(people['b']['items']))
            (await confirm_group(initial['revision'], people)).raise_for_status()
            (await confirm_group((await read())['revision'], props)).raise_for_status()
            (await submit_batch({'revision': (await read())['revision'], 'decisions': {first: {
                'task_id': people['a']['task_id'], 'story_id': first}}})).raise_for_status()
            grouped = await group_review()
            deletion = {'revision': grouped['revision'], 'expected_impact': {}, 'decisions': {},
                        'delete_group': {'story_id': first, 'members': {
                            first: people['a']['task_id'], other_id: people['b']['task_id']}}}
            moving = {'b': {'task_id': people['b']['task_id'], 'items': {other_id: {'story_id': other_id}}}}
            (await confirm_group(grouped['revision'], moving)).raise_for_status()
            moved = await read()
            for version in (grouped['revision'], moved['revision']):
                assert (await submit_batch({**deletion, 'revision': version})).status_code == 409
                assert await read() == moved
            (await confirm_group(moved['revision'], {'b': people['b']})).raise_for_status()
            deletion['revision'] = (await read())['revision']
            replies = await asyncio.gather(submit_batch(deletion), submit_batch(deletion))
            result = await read()
            for response in replies:
                assert response.raise_for_status().json()['data'] == result
            assert result['revision'] == deletion['revision'] + 1
            assert not result['contexts']['a']['objects']
            assert all(not context['skipped_objects'] for context in result['contexts'].values())
            assert (await group_review())['items'] == [item for item in grouped['items'] if item['candidate']['kind'] == 'prop']
            for scene, batch in result['candidate_edits'].items():
                assert set(batch['items']) == set(props[scene]['items'])

            # 连续确认期间接管，迟到的旧窗口和回执重试均不能覆盖另一个分组的决定。
            path = f'chapters/{chapter}/storyboard-drafts/{uuid4()}'
            (await client.put(path, params=query, json=edit)).raise_for_status()
            opened = await client.post(path + '/editor', params=query, headers=old, json={'action': 'open'})
            await extract(old)
            await extract(old, 'b')
            initial = await group_review()
            initial_draft = await read()
            people = group_changes(initial)
            props = group_changes(initial, 'prop')
            person = next(iter(people['a']['items']))
            task_id = people['a']['task_id']
            version = initial['revision']
            uncheck = {'a': {'task_id': task_id, 'items': {person: {'selected': False}}}}
            (await confirm_group(version, uncheck)).raise_for_status()
            duplicate = await asyncio.gather(*(confirm_group(version, people) for _ in range(2)))
            assert sorted(reply.status_code for reply in duplicate) == [200, 409]
            assert (await read())['revision'] == version + 1
            version += 1
            take = {'action': 'take', 'epoch': opened.raise_for_status().json()['data']['epoch']}
            (await client.post(path + '/editor', params=query, headers=new, json=take)).raise_for_status()
            fields = {'a': {'task_id': task_id, 'items': {person: {
                'description': '新输入', 'reference_changed': True, 'asset_id': None}}}}
            late, old_edit, latest_edit, group_save = await asyncio.gather(
                confirm_group(version, props), confirm_group(version, uncheck),
                confirm_group(version, fields, new), confirm_group(version, props, new))
            assert late.status_code == old_edit.status_code == 409
            assert sorted([latest_edit.status_code, group_save.status_code]) == [200, 409]
            retry = fields if group_save.is_success else props
            (await confirm_group(version + 1, retry, new)).raise_for_status()
            assert (await confirm_group(version + 1, retry, new)).status_code == 409
            restored = await read()
            assert restored['revision'] == version + 2
            assert restored['contexts'] == initial_draft['contexts']
            assert restored['waiting_scene_ids'] == initial_draft['waiting_scene_ids']
            retained = restored['candidate_edits']['a']['items'][person]
            assert retained['selected'] is False and retained['description'] == '新输入' and retained['reference_changed']
            before_adoption = await group_review()
            decisions = {}
            for row in before_adoption['items']:
                obj = row['candidate']['id']
                assignment = people if row['candidate']['kind'] == 'character' else props
                assert not row['adopted'] and row['story_id'] == assignment[row['scene_id']]['items'][obj]['story_id']
                if row['selected'] is not False:
                    decisions[obj] = {'story_id': row['story_id'], 'task_id': row['task_id']}
            assert len(decisions) == 3
            payload = {'revision': restored['revision'], 'decisions': decisions}
            for _ in range(2):
                response = await client.post(path + '/cross-scene-objects', params=query, headers=new, json=payload)
                assert response.raise_for_status().json()['data']['revision'] == restored['revision'] + 1
            assert {row['candidate']['id'] for row in (await group_review())['items'] if row['adopted']} == set(decisions)
            assert (await read())['candidate_edits']['a']['items'][person] == retained

            # 第二份草稿只采用一项，未选候选的暂存与正式采用争用同一修订。
            foreign_story = key
            path = other
            editor = await client.post(path + '/editor', params=query, headers=old, json={'action': 'open'})
            batch = await extract(old)
            overview = (await client.get(path + '/cross-scene-objects', params=query)).raise_for_status().json()['data']
            first, second = [row['candidate']['id'] for row in overview['items']]
            key = first
            revision = overview['revision']
            for invalid in (foreign_story, second, uuid4().hex):
                assert (await stage(old, revision, batch, story_id=invalid)).status_code == 409
            assert (await client.get(path + '/cross-scene-objects', params={'project_id': uuid4().hex})).status_code == 404
            other_batch = await extract(old, 'b')
            review = (await client.get(path + '/cross-scene-objects', params=query)).raise_for_status().json()['data']
            source = next(row['candidate']['id'] for row in review['items']
                          if row['scene_id'] == 'b' and row['candidate']['kind'] == 'prop')
            linked = await client.put(path + '/candidate-edits', params=query, headers=old, json={
                'revision': review['revision'], 'changes': {
                    'a': {'task_id': batch, 'items': {first: {'selected': False}, second: {'story_id': source}}},
                    'b': {'task_id': other_batch, 'items': {source: {'story_id': source, 'selected': False}}}}})
            revision = linked.raise_for_status().json()['data']['revision']
            take = {'action': 'take', 'epoch': editor.raise_for_status().json()['data']['epoch']}
            (await client.post(path + '/editor', params=query, headers=new, json=take)).raise_for_status()

            async def partial(window, version):
                return await client.post(path + '/cross-scene-objects', params=query, headers=window, json={
                    'revision': version, 'decisions': {second: {'task_id': batch, 'story_id': source}}})

            rejected, accepted, staged = await asyncio.gather(
                partial(old, revision), partial(new, revision), stage(new, revision, batch, name='保留的编辑'))
            assert rejected.status_code == 409
            assert sorted([accepted.status_code, staged.status_code]) == [200, 409]
            current = (await read())['revision']
            submitted = current if staged.is_success else revision
            if staged.is_success:
                (await partial(new, submitted)).raise_for_status()
            # 忽略成功回执，按原修订和原决定核实，不重复采用或撤权。
            applied = await read()
            # 旧窗口即便重放与新窗口完全相同的决定，也不能领取成功回执或继续暂存。
            late_stage, late_formal = await asyncio.gather(
                stage(old, applied['revision'], batch, selected=True), partial(old, submitted))
            assert late_stage.status_code == late_formal.status_code == 409
            assert await read() == applied
            replay = await partial(new, submitted)
            assert replay.raise_for_status().json()['data'] == applied
            assert applied['revision'] == submitted + 1
            if not staged.is_success:
                (await stage(new, current, batch, name='保留的编辑')).raise_for_status()
            result = await read()
            assert [obj['id'] for obj in result['contexts']['a']['objects']] == [second]
            assert result['contexts']['a']['objects'][0]['story_id'] == source
            assert result['candidate_edits']['b']['items'][source]['selected'] is False
            assert second not in result['candidate_edits']['a']['items']
            late = await client.put(path + '/candidate-edits', params=query, headers=new, json={
                'revision': revision, 'changes': {'a': {'task_id': batch, 'items': {second: {'story_id': second}}}}})
            assert late.status_code == 409
            assert (await read())['contexts'] == result['contexts']
            remaining = result['candidate_edits']['a']['items'][first]
            assert remaining['selected'] is False and remaining['name'] == '保留的编辑'
            assert (await partial(new, revision)).status_code == 409
            assert (await stage(old, result['revision'], batch, name='旧窗口')).status_code == 409

            async def edit_text(version):
                return await client.post(path + '/cross-scene-objects', params=query, headers=new, json={
                    'revision': version, 'decisions': {second: {'task_id': batch, 'story_id': source,
                                                               'name': '  细雨  ', 'description': '淅淅沥沥'}}})

            formal, temporary = await asyncio.gather(edit_text(result['revision']),
                stage(new, result['revision'], batch, name='稍后核对'))
            assert sorted([formal.status_code, temporary.status_code]) == [200, 409]
            version = (await read())['revision']
            if formal.is_success:
                (await stage(new, version, batch, name='稍后核对')).raise_for_status()
            else:
                (await edit_text(version)).raise_for_status()
            result = await read()
            rain = result['contexts']['a']['objects'][0]
            assert (rain['name'], rain['description']) == ('细雨', '淅淅沥沥')
            assert result['candidate_edits']['a']['items'][first]['selected'] is False
            assert result['candidate_edits']['a']['items'][first]['name'] == '稍后核对'
            assert result['candidate_edits']['b']['items'][source]['selected'] is False

            # 拆出正式成员与改写未采用候选争用同一修订，归属与新名称不可部分生效。
            async def split(version):
                return await client.post(path + '/cross-scene-objects', params=query, headers=new, json={
                    'revision': version, 'decisions': {}, 'adjustment': {
                        'source_id': source, 'member_ids': [second], 'name': '另一件道具'}})

            separated, edited = await asyncio.gather(split(result['revision']),
                stage(new, result['revision'], batch, name='并发候选'))
            assert sorted([separated.status_code, edited.status_code]) == [200, 409]
            restored = await read()
            if edited.is_success:
                assert restored['contexts'] == result['contexts']
                assert restored['story_names'] == result['story_names']
                (await split(restored['revision'])).raise_for_status()
            result = await read()
            identity = result['contexts']['a']['objects'][0]['story_id']
            assert identity != source and result['story_names'][identity] == '另一件道具'
            assert result['candidate_edits']['b']['items'][source] == restored['candidate_edits']['b']['items'][source]
            assert not result['contexts'].get('b', {}).get('objects')
            assert len(result['contexts']['a']['objects']) == 1

            # 旧窗口与当前窗口同时提交，合并必须在同一修订内保留目标身份和未选状态。
            async def merge(window, version, destination=source):
                return await client.post(path + '/cross-scene-objects', params=query, headers=window, json={
                    'revision': version, 'decisions': {}, 'adjustment': {'source_id': identity,
                        'target_id': destination, 'member_ids': [second], 'name': '合并后的道具'}})

            for invalid in (first, identity, foreign_story):
                assert (await merge(new, result['revision'], invalid)).status_code == 409
            assert await read() == result
            rejected, combined, staged = await asyncio.gather(
                merge(old, result['revision']), merge(new, result['revision']),
                stage(new, result['revision'], batch, name='保留并发输入'))
            assert rejected.status_code == 409
            assert sorted([combined.status_code, staged.status_code]) == [200, 409]
            if staged.is_success:
                unchanged = await read()
                assert unchanged['contexts'] == result['contexts']
                assert unchanged['story_names'] == result['story_names']
                (await merge(new, unchanged['revision'])).raise_for_status()
            merged = await read()
            assert merged['story_names'][source] == '合并后的道具'
            assert identity not in merged['story_names']
            assert merged['contexts']['a']['objects'] == [{**result['contexts']['a']['objects'][0], 'story_id': source}]
            assert merged['candidate_edits']['b'] == result['candidate_edits']['b']
            assert not merged['contexts'].get('b', {}).get('objects')
            result = merged

            # 在另一场候选的主图已替换时，不能先保存第一场的修改和采用。
            role = uuid4().hex
            (await client.post('entities/character', json={
                'id': role, 'project_id': project, 'name': '小雨'})).raise_for_status()
            images = f'entities/character/{role}/images'
            files = []
            for name in ['old.png', 'new.png']:
                upload = await client.post('files/upload', files={'file': (name, name.encode(), 'image/png')},
                                           data={'project_id': project, 'usage_kind': 'generation_upload'})
                files.append(upload.raise_for_status().json()['data']['id'])
            # 历史相册只读。用夹具模拟旧数据及外部变更，画布仍走公开接口。
            async def legacy_portrait(character_id, file_id):
                async with sessions.begin() as db:
                    member = CharacterImage(character_id=character_id, file_id=file_id, view_angle='FRONT',
                                            is_primary=True, is_view_default=True)
                    db.add(member)
                return member.id

            member_id = await legacy_portrait(role, files[0])

            async def replace_legacy(file_id):
                async with sessions.begin() as db:
                    member = await db.get(CharacterImage, member_id, with_for_update=True)
                    member.file_id = file_id

            assert (await client.post(images, json={'file_id': files[1]})).status_code == 409
            assert (await client.patch(f'{images}/{member_id}', json={'file_id': files[1]})).status_code == 409
            target = next(row['candidate']['id'] for row in review['items']
                          if row['scene_id'] == 'b' and row['candidate']['kind'] == 'character')
            # 未采用成员与新组一起保存造型，另一窗口读取不到只包含身份的中间结果。
            (await stage(new, result['revision'], batch, story_id=first)).raise_for_status()
            snapshot = await read()

            async def group_reference(version, file):
                return await client.post(path + '/cross-scene-objects', params=query, headers=new, json={
                    'revision': version, 'decisions': {}, 'group_names': {'new:costume': '造型组'},
                    'group_changes': {first: {'task_id': batch, 'story_id': 'new:costume',
                        'reference_changed': True, 'asset_id': role if file else None, 'image_file_id': file}}})

            for file in files:
                blocked = await group_reference(snapshot['revision'], file)
                assert blocked.status_code == 409 and '角色相册已停用' in blocked.text
            assert await read() == snapshot
            grouped, other_edit, during = await asyncio.gather(group_reference(snapshot['revision'], None),
                stage(new, snapshot['revision'], batch, name='其他输入'), read())
            assert sorted([grouped.status_code, other_edit.status_code]) == [200, 409]
            if not grouped.is_success:
                updated = await read()
                assert updated['story_names'] == snapshot['story_names']
                (await group_reference(updated['revision'], None)).raise_for_status()
            result = await read()
            for version in [during, result]:
                change = version['candidate_edits']['a']['items'][first]
                if version is during and change['story_id'] == first:
                    assert not change.get('asset_id')
                    continue
                assert version['story_names'][change['story_id']] == '造型组'
                assert not change.get('asset_id') and not change.get('image_file_id')
                assert change['selected'] is False
            joint = {'revision': result['revision'], 'decisions': {
                second: {'task_id': batch, 'story_id': second},
                first: {'task_id': batch, 'story_id': first},
                target: {'task_id': other_batch, 'story_id': target, 'asset_id': role, 'image_file_id': files[0]}}}

            async def submit():
                return await client.post(path + '/cross-scene-objects', params=query, headers=new, json=joint)

            # 分组已合并时，不能用拆分时看到的旧范围写入两场。
            stale = await client.post(path + '/cross-scene-objects', params=query, headers=new,
                                      json={**joint, 'revision': restored['revision']})
            assert stale.status_code == 409
            assert await read() == result

            # 打开批量面板后资源被删除，其他成员也不能部分生效。
            removed = uuid4().hex
            (await client.post('entities/character', json={
                'id': removed, 'project_id': project, 'name': '待删除参考'})).raise_for_status()
            await legacy_portrait(removed, files[0])
            joint['decisions'][target]['asset_id'] = removed
            deletion_review = (await client.get(f'entities/character/{removed}/removal')).json()['data']['review']
            (await client.delete(f'entities/character/{removed}', params={'review': deletion_review})).raise_for_status()
            assert (await submit()).status_code == 409
            assert await read() == result
            joint['decisions'][target]['asset_id'] = role

            await replace_legacy(files[1])
            assert (await submit()).status_code == 409
            assert await read() == result
            joint['decisions'][target]['image_file_id'] = files[1]
            _, concurrent = await asyncio.gather(replace_legacy(files[0]), submit())
            assert concurrent.status_code == 409
            assert await read() == result
            joint['decisions'][target].update(asset_id=None, image_file_id=None)
            (await submit()).raise_for_status()
            committed = await read()
            assert committed['revision'] == result['revision'] + 1
            assert len(committed['contexts']['a']['objects']) == 2
            assert len(committed['contexts']['b']['objects']) == 1
            assert (await submit()).raise_for_status().json()['data'] == committed
            assert await read() == committed

            # 同一原修订的另一决定不能冒领丢失的回执。
            different = {**joint, 'decisions': {first: joint['decisions'][first]}}
            assert (await client.post(path + '/cross-scene-objects', params=query, headers=new,
                                      json=different)).status_code == 409
            assert await read() == committed

            # 只提交两名成员的最终归属。旧窗口不能提交中间试选，读取也不能只看到一半。
            async def move(window, decisions):
                return await client.post(path + '/cross-scene-objects', params=query, headers=window, json={
                    'revision': committed['revision'], 'decisions': decisions})

            moves = {first: {'task_id': batch, 'story_id': target}, second: {'task_id': batch, 'story_id': source}}
            stale, moved, during = await asyncio.gather(move(old, {first: moves[first]}), move(new, moves), read())
            assert stale.status_code == 409
            final = moved.raise_for_status().json()['data']
            assert during['contexts'] in (committed['contexts'], final['contexts'])
            assert {obj['id']: obj['story_id'] for obj in final['contexts']['a']['objects']} == {
                first: target, second: source}
            assert final['contexts']['b'] == committed['contexts']['b']
            assert (await move(new, {first: moves[first]})).status_code == 409
            assert await read() == final

            # 同一轮拆出两个不同类型的新分组并命名，不能混入旧窗口或同修订的其他命名。
            async def regroup(window, label):
                return await client.post(path + '/cross-scene-objects', params=query, headers=window, json={
                    'revision': final['revision'], 'decisions': {},
                    'group_changes': {first: {'task_id': batch, 'story_id': 'new:actor'},
                                      second: {'task_id': batch, 'story_id': 'new:prop'}},
                    'group_names': {'new:actor': label, 'new:prop': label + '道具'}})

            old_result, left, right = await asyncio.gather(regroup(old, '旧窗口'), regroup(new, '小雨'), regroup(new, '阿雨'))
            assert old_result.status_code == 409
            assert sorted([left.status_code, right.status_code]) == [200, 409]
            latest = await read()
            label = '小雨' if left.is_success else '阿雨'
            targets = {obj['id']: obj['story_id'] for obj in latest['contexts']['a']['objects']}
            assert latest['story_names'][targets[first]] == label
            assert latest['story_names'][targets[second]] == label + '道具'
            assert latest['contexts']['b'] == final['contexts']['b']
            assert latest['candidate_edits'] == final['candidate_edits']
            # 重提后，普通部分采用和显式核对争用修订。重放保留原文，不覆盖其他更新。
            another = await extract(new)
            overview = (await client.get(path + '/cross-scene-objects', params=query)).raise_for_status().json()['data']
            assert {row['candidate']['id'] for row in overview['items'] if row['reason_code'] == 'updated'} == {first, second}
            original_text = next(obj for obj in latest['contexts']['a']['objects'] if obj['id'] == first)
            decision = {'task_id': another, 'story_id': targets[first], 'review_update': True,
                        'name': original_text['name'], 'description': original_text['description']}
            addition = {'task_id': other_batch, 'story_id': source}

            async def resolve(version, choices):
                return await client.post(path + '/cross-scene-objects', params=query, headers=new, json={
                    'revision': version, 'decisions': choices})

            version = overview['revision']
            unsafe = await client.post(path + '/cross-scene-objects', params=query, headers=new, json={
                'revision': version, 'safe_only': True, 'decisions': {first: decision}})
            assert unsafe.status_code == 409
            assert (await read())['revision'] == version
            kept, added = await asyncio.gather(resolve(version, {first: decision}), resolve(version, {source: addition}))
            assert sorted([kept.status_code, added.status_code]) == [200, 409]
            intermediate = await read()
            if kept.is_success:
                assert intermediate['candidate_edits']['b']['items'][source]['selected'] is False
                (await resolve(intermediate['revision'], {source: addition})).raise_for_status()
            else:
                assert intermediate['contexts']['a']['objects'] == latest['contexts']['a']['objects']
                (await resolve(intermediate['revision'], {first: decision})).raise_for_status()
            resolved = await read()
            assert resolved['contexts']['a']['objects'] == latest['contexts']['a']['objects']
            assert resolved['runs'] == latest['runs']
            remaining = (await client.get(path + '/cross-scene-objects', params=query)).raise_for_status().json()['data']
            assert [row['candidate']['id'] for row in remaining['items'] if row['reason_code'] == 'updated'] == [second]

            async def remove(version, **fields):
                return await client.put(path + '/context', params=query, headers=new, json={
                    'revision': version, 'scene_id': 'a', 'object_id': second, **fields})

            deletion = {'scope': 'remove_object', 'object_task': another}
            removed = (await remove(resolved['revision'], **deletion)).raise_for_status().json()['data']
            assert (await remove(resolved['revision'], **deletion)).raise_for_status().json()['data'] == removed
            assert removed['contexts']['b'] == resolved['contexts']['b']
            review = (await client.get(path + '/cross-scene-objects', params=query)).raise_for_status().json()['data']
            assert all(item['candidate']['id'] != second for item in review['items'])

            (await client.put(path + '/context', params=query, headers=new, json={
                'revision': removed['revision'], 'scene_id': 'a', 'scope': 'allow_rediscovery'})).raise_for_status()
            fresh = await extract(new)
            key = second
            discard = {'scope': 'object', 'object_action': 'discard', 'choices': {second: None}, 'object_task': fresh}
            version = (await read())['revision']
            dropped, change = await asyncio.gather(remove(version, **discard), stage(new, version, fresh, name='道具'))
            assert sorted([dropped.status_code, change.status_code]) == [200, 409]
            if change.is_success:
                version = (await read())['revision']
                (await remove(version, **discard)).raise_for_status()
            assert (await remove(version, **discard)).raise_for_status().json()['data'] == await read()
            assert (await remove(version, **deletion)).status_code == 409
            review = (await client.get(path + '/cross-scene-objects', params=query)).raise_for_status().json()['data']
            assert all(item['candidate']['id'] != second for item in review['items'])
            assert any(item['candidate']['id'] == first for item in review['items'])

            # 旧决定不能覆盖先保存的新归属和参考，确认后仍使用同一份已保存依据。
            prior = review['revision']
            reassigned = {'task_id': fresh, 'story_id': target}
            reference = {**reassigned, 'asset_id': role, 'image_file_id': files[0], 'reference_changed': True}
            ignored = await client.post(path + '/cross-scene-objects', params=query, headers=new, json={
                'revision': prior, 'group_changes': {first: reference}, 'decisions': {}})
            assert ignored.status_code == 409
            assert (await read())['revision'] == prior
            reference.update(asset_id=None, image_file_id=None)
            moved = await client.post(path + '/cross-scene-objects', params=query, headers=new, json={
                'revision': prior, 'group_changes': {first: reassigned}, 'decisions': {first: reference}})
            linked = moved.raise_for_status().json()['data']
            assert linked['object_review_states']['a'] == 'pending'
            assert (await resolve(prior, {first: {**decision, 'task_id': fresh}})).status_code == 409
            assert await read() == linked
            accepted = await resolve(linked['revision'], {first: {
                **reference, 'reference_changed': False, 'review_update': True, 'name': '小雨', 'description': '新蓝衣'}})
            confirmed = accepted.raise_for_status().json()['data']
            assert confirmed['contexts']['a']['objects'][0] == {
                **linked['contexts']['a']['objects'][0], 'name': '小雨', 'description': '新蓝衣'}
            assert confirmed['object_review_states']['a'] == 'reviewed'

            # 删除资源与同时改名、变更参考的正式提交竞争，只允许完整写入或整批拒绝。
            costume = uuid4().hex
            (await client.post('entities/character', json={
                'id': costume, 'project_id': project, 'name': '待删造型'})).raise_for_status()
            await legacy_portrait(costume, files[1])
            changes = {first: {**reference, 'asset_id': costume, 'image_file_id': files[1], 'name': '新造型'}}
            deletion_review = (await client.get(f'entities/character/{costume}/removal')).json()['data']['review']
            saved, deleted, during = await asyncio.gather(resolve(confirmed['revision'], changes),
                client.delete(f'entities/character/{costume}', params={'review': deletion_review}), read())
            assert saved.status_code == 409
            assert deleted.status_code in (200, 409)
            last = await read()
            assert during['contexts'] == last['contexts'] == confirmed['contexts']
            assert last['revision'] == confirmed['revision']

            # 两形象共用同一段，逆序返回时不可互换编辑与参考，换主图后保留原引用并提示失效。
            path = f'chapters/{chapter}/storyboard-drafts/{uuid4()}'
            (await client.put(path, params=query, json=edit)).raise_for_status()
            (await client.post(path + '/editor', params=query, headers=new, json={'action': 'open'})).raise_for_status()
            appearances.extend(['少年', '老年'])
            initial_task = await extract(new)
            start = await read()
            young, older = (await group_review())['items']
            key = young['candidate']['id']
            older_id = older['candidate']['id']
            assert key != older_id and young['story_id'] == older['story_id']
            await replace_legacy(files[0])
            refused = await stage(new, start['revision'], initial_task, description='少年的衣着',
                                  reference_changed=True, asset_id=role, image_file_id=files[0])
            assert refused.status_code == 409 and '角色相册已停用' in refused.text
            assert await read() == start
            (await stage(new, start['revision'], initial_task, description='少年的衣着')).raise_for_status()
            # 仅构造升级前已绑定的历史输入，后续经公开接口核对保护和迟到回执。
            from app.models.directing import StoryboardDraft
            from copy import deepcopy
            async with sessions.begin() as db:
                existing = await db.get(StoryboardDraft, start['id'], with_for_update=True)
                edits = deepcopy(existing.candidate_edits)
                edits['a']['items'][key].update(reference_changed=True, asset_id=role, image_file_id=files[0])
                existing.candidate_edits = edits
            start = await read()
            (await client.post(path + '/cross-scene-objects', params=query, headers=new, json={
                'revision': start['revision'], 'decisions': {older_id: {'task_id': initial_task,
                    'story_id': older['story_id']}}})).raise_for_status()
            start = await read()
            appearances.reverse()
            release.clear()
            started.clear()
            accepted = await client.post(path + '/objects', headers=new, params={
                **query, 'scene_id': 'a', 'request_id': str(uuid4()), 'discard_candidate_revision': start['revision']})
            task_id = accepted.raise_for_status().json()['data']['task_id']
            await worker.tick()
            assert await asyncio.to_thread(started.wait, 5)
            _, rejected = await asyncio.gather(
                replace_legacy(files[1]),
                stage(new, start['revision'], initial_task, description='重提期间的旧输入'))
            assert rejected.status_code == 409
            release.set()
            for _ in range(100):
                await worker.tick()
                current = await read()
                if current['object_task_statuses']['a'] == 'succeeded':
                    break
                await asyncio.sleep(.05)
            assert current['contexts'] == start['contexts']
            assert current['candidate_edits']['a']['task_id'] == task_id
            items = {item['candidate']['id']: item for item in (await group_review())['items']}
            assert set(items) == {key, older_id}
            assert items[older_id]['adopted'] and not items[key]['adopted']
            assert items[key]['candidate']['description'] == '少年的衣着'
            assert items[key]['extracted_candidate']['description'] == '少年蓝衣'
            assert items[key]['reason_code'] == 'image_changed'
            assert items[key]['image_file_id'] == files[0]

            # 选段内前后各只有同一成员时，模型改判形象仍需核对，不能生成第二个成员。
            path = f'chapters/{chapter}/storyboard-drafts/{uuid4()}'
            (await client.put(path, params=query, json=edit)).raise_for_status()
            (await client.post(path + '/editor', params=query, headers=new, json={'action': 'open'})).raise_for_status()
            appearances[:] = ['少年']
            first_task = await extract(new)
            before = await read()
            young, = (await group_review())['items']
            key = young['candidate']['id']
            (await client.post(path + '/cross-scene-objects', params=query, headers=new, json={
                'revision': before['revision'], 'decisions': {key: {'task_id': first_task,
                    'story_id': young['story_id']}}})).raise_for_status()
            before = await read()
            appearances[:] = ['老年']
            await extract(new)
            updated, = (await group_review())['items']
            assert updated['candidate']['id'] == key and updated['reason_code'] == 'updated'
            assert updated['appearance_id'] == young['appearance_id']
            assert updated['extracted_appearance_id'] != young['appearance_id']
            latest = await read()
            assert latest['contexts'] == before['contexts']
            original, = latest['contexts'][updated['scene_id']]['objects']
            missing_choice = await client.post(path + '/cross-scene-objects', params=query, headers=new, json={
                'revision': latest['revision'], 'decisions': {key: {'story_id': young['story_id'],
                    'task_id': updated['task_id'], 'review_update': True,
                    'name': original['name'], 'description': original['description']}}})
            assert missing_choice.status_code == 409
            implicit = await client.put(path + '/context', params=query, headers=new, json={
                'revision': latest['revision'], 'scope': 'object', 'object_id': key,
                'scene_id': updated['scene_id'], 'object_action': 'adopt', 'object_task': updated['task_id'],
                'object_description': '绕过形象核对', 'choices': {key: None}})
            assert implicit.status_code == 409
            (await client.post(path + '/cross-scene-objects', params=query, headers=new, json={
                'revision': latest['revision'], 'decisions': {key: {'story_id': young['story_id'],
                    'task_id': updated['task_id'], 'review_update': True,
                    'name': original['name'], 'description': original['description'],
                    'appearance_id': updated['extracted_appearance_id']}}})).raise_for_status()
            result, = (await read())['contexts'][updated['scene_id']]['objects']
            assert result == {**original, 'appearance_id': updated['extracted_appearance_id']}
    finally:
        release.set()
        app.dependency_overrides.pop(get_db, None)
        await asyncio.to_thread(worker.text_pool.shutdown, wait=True)
        await engine.dispose()


@pytest.mark.integration
@pytest.mark.asyncio
async def test_waiting_authorization_survives_only_unchanged_continuity(monkeypatch):
    """在模型边界暂停前场，对照改选、撤权和未撤销时的受理结果。"""
    import json
    from threading import Event

    from langchain_core.language_models.chat_models import BaseChatModel
    from langchain_core.messages import AIMessage
    from langchain_core.outputs import ChatGeneration, ChatResult

    from app import task_worker

    entered, release = Event(), Event()
    calls = []

    class ExternalModel(BaseChatModel):
        @property
        def _llm_type(self):
            return 'continuity-test'

        def _generate(self, messages, stop=None, run_manager=None, **kwargs):
            args = json.loads(messages[1].content)
            result = {'issues': []}
            if args.get('script_text') == '站定。':
                result = {'objects': [{'kind': 'character', 'name': '小雨', 'excerpt': '站定。', 'description': '站立'},
                                      {'kind': 'prop', 'name': '纸伞', 'excerpt': '站定。', 'description': '蓝色'}]}
            elif 'storyboard_draft' not in args:
                source = args['script_text']
                calls.append(source)
                if source == '起身。':
                    entered.set()
                    assert release.wait(20)
                result = {'shots': [{'id': 'entry', 'excerpt': source, 'visible_result': {
                    'state': 'fact', 'text': source, 'excerpt': source}}]}
            return ChatResult(generations=[ChatGeneration(message=AIMessage(content=json.dumps(result, ensure_ascii=False)))])

    monkeypatch.setattr(task_worker, 'build_langchain_chat', lambda **_: ExternalModel())
    engine = create_async_engine(isolated_database_url())
    sessions = async_sessionmaker(engine, expire_on_commit=False)

    async def database():
        async with sessions.begin() as session:
            yield session

    project, chapter = uuid4().hex, uuid4().hex
    app.dependency_overrides[get_db] = database
    worker = task_worker.TaskWorker(sessions)
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test/api/v1/studio/') as client, _default_model(client):
            raw = '起身。站定。挥手。'
            (await client.post('projects', json={'id': project, 'name': project, 'style': '真人都市'})).raise_for_status()
            (await client.post('chapters', json={'id': chapter, 'project_id': project, 'title': '承接',
                                                 'index': 1, 'raw_text': raw})).raise_for_status()
            query = {'project_id': project}
            scenes = [{'id': str(i), 'title': str(i), 'span': {'start': i * 3, 'end': i * 3 + 3},
                       'selected': i != 1, 'predecessor_id': '0' if i == 2 else None} for i in range(3)]
            for action in ('legacy', 'narrow', 'same', 'late', 'stop', 'replace', 'object', 'started', 'keep', 'sync'):
                path = f'chapters/{chapter}/storyboard-drafts/{uuid4()}'
                edit = {'revision': 0, 'source_version': sha256(raw.encode()).hexdigest(), 'stage': 'configure', 'scenes': scenes}
                draft = (await client.put(path, params=query, json=edit)).raise_for_status().json()['data']
                if action in ('narrow', 'same', 'late'):
                    note = {'id': 'light', 'text': '保持侧光'}
                    draft = (await client.put(path + '/context', params=query, json={
                        'revision': draft['revision'], 'scope': 'shared_notes', 'scene_id': '0',
                        'shooting_notes': [note]})).raise_for_status().json()['data']
                if action in ('object', 'started'):
                    draft = (await client.put(path + '/context', params=query, json={
                        'revision': draft['revision'], 'scope': 'object', 'scene_id': '2', 'object_action': 'add',
                        'object_id': 'lin', 'object_kind': 'character', 'object_name': '林渡',
                        'choices': {'lin': None}})).raise_for_status().json()['data']
                if action == 'keep':
                    (await client.post(path + '/objects', params={
                        **query, 'scene_id': '1', 'request_id': str(uuid4())})).raise_for_status()
                    for _ in range(100):
                        await worker.tick()
                        draft = (await client.get(path, params=query)).raise_for_status().json()['data']
                        if draft['object_task_statuses']['1'] == 'succeeded':
                            break
                        await asyncio.sleep(.05)
                    review = (await client.get(path + '/cross-scene-objects', params=query)).raise_for_status().json()['data']
                    options = (await client.get(path + '/objects', params={**query, 'scene_id': '1'})).raise_for_status().json()['data']
                    assert options['status'] == 'succeeded', options.get('error')
                    first, second = review['items']

                async def confirm_unrelated(member):
                    current = (await client.get(path, params=query)).raise_for_status().json()['data']
                    key = member['candidate']['id']
                    payload = {'revision': current['revision'], 'expected_impact': current['object_impact'],
                               'decisions': {key: {'story_id': key, 'task_id': member['task_id']}}}
                    responses = await asyncio.gather(*(client.post(path + '/cross-scene-objects', params=query, json=payload)
                                                       for _ in range(2)))
                    latest = (await client.get(path, params=query)).raise_for_status().json()['data']
                    for response in responses:
                        assert response.raise_for_status().json()['data']['revision'] == current['revision'] + 1
                    assert latest['runs'] == current['runs']
                    assert latest['waiting_scene_ids'] == current['waiting_scene_ids']
                    assert sum(obj['id'] == key for obj in latest['contexts']['1']['objects']) == 1

                body = {'revision': draft['revision'], 'request_id': str(uuid4())}
                entered.clear()
                release.clear()
                calls.clear()
                if action == 'started':
                    classification = dict(id='opening', start=0, end=3, excerpt='起身。', category='剧情正文')
                    (await save_chapter(client, f'chapters/{chapter}', json={'source_classifications': [classification]})).raise_for_status()
                    preview = (await client.get(path + '/sync-preview', params=query)).raise_for_status().json()['data']
                    assert preview['direct'] == ['0'] and preview['dependent'] == ['2']
                    assert not preview['waiting']
                start = (await client.post(path + '/generate', params=query, json=body)).raise_for_status().json()['data']
                assert start['waiting_scene_ids'] == ['2']
                if action == 'legacy':
                    # 仅布置历史数据，旧版本只保存等待 ID；所有行为观察均走公开 API。
                    from sqlalchemy import text
                    async with engine.begin() as historical:
                        await historical.execute(text(
                            "UPDATE storyboard_drafts SET waiting_authorizations=JSON_ARRAY('2') WHERE id=:id"
                        ), {'id': draft['id']})
                for _ in range(100):
                    await worker.tick()
                    if entered.is_set():
                        break
                    await asyncio.sleep(.05)
                assert entered.is_set()
                if action == 'started':
                    waiting = (await client.get(path + '/sync-preview', params=query)).raise_for_status().json()['data']
                    assert waiting['waiting'] == ['2']
                    sync = dict(request_id=str(uuid4()), version=preview['version'], choices={})
                    assert (await client.post(path + '/sync', params=query, json=sync)).status_code == 409
                    assert (await client.get(path + '/sync-preview', params=query)).json()['data'] == waiting
                if action == 'keep':
                    # 前场仍运行且后场等待授权时，确认未勾选场次不能撤权。
                    await confirm_unrelated(first)
                elif action in ('narrow', 'same', 'late'):
                    ids = ['0', '2'] if action == 'same' else ['0', '1']
                    change = {'revision': draft['revision'], 'scope': 'shared_notes', 'scene_id': '0',
                              'expected_impact': start['object_impact'], 'shooting_notes': [{**note, 'scene_ids': ids}]}
                    if action != 'late':
                        saved = (await client.put(path + '/context', params=query, json=change)).raise_for_status().json()['data']
                        assert saved['retained_scene_ids'] == ['0']
                        assert saved['waiting_scene_ids'] == (['2'] if action == 'same' else [])
                elif action == 'sync':
                    update = {'id': 'person', 'policy_version': 2, 'source_version': edit['source_version'],
                              'start': 0, 'end': 2, 'excerpt': '起身', 'text': '林渡起身'}
                    (await save_chapter(client, f'chapters/{chapter}', json={'source_explanations': [update]})).raise_for_status()
                    current = (await client.get(path, params=query)).raise_for_status().json()['data']
                    saved = (await client.post(path + '/source-explanations', params=query, json={
                        'revision': draft['revision'], 'version': current['explanation_update']['version'],
                        'expected_impact': current['object_impact']})).raise_for_status().json()['data']
                    assert not saved['waiting_scene_ids'] and not saved['runs']
                elif action == 'stop':
                    (await client.post(path + '/stop', params=query, json={
                        'revision': body['revision'], 'task_id': None})).raise_for_status()
                elif action == 'replace':
                    replacement = [*scenes[:2], {**scenes[2], 'predecessor_id': '1'}]
                    (await client.put(path, params=query, json={
                        **edit, 'revision': body['revision'], 'scenes': replacement})).raise_for_status()
                elif action in ('object', 'started'):
                    member = draft['contexts']['2']['objects'][0]['id']
                    change = {'revision': draft['revision'], 'scope': 'object', 'scene_id': '2',
                              'object_action': 'refresh', 'object_id': member, 'choices': {member: None},
                              'object_description': '红衣', 'expected_impact': {}}
                    # 保存开始前尚无等待授权。前场启动后，旧的安全保存必须要求重新核对。
                    response = await client.put(path + '/context', params=query, json=change)
                    assert response.status_code == 409, response.text
                    current = (await client.get(path, params=query)).raise_for_status().json()['data']
                    assert current['waiting_scene_ids'] == ['2']
                    assert current['contexts']['2']['objects'][0]['description'] == ''
                    change['expected_impact'] = current['object_impact']
                    if action == 'object':
                        result = await client.put(path + '/context', params=query, json=change)
                        saved = result.raise_for_status().json()['data']
                        assert saved['contexts']['2']['objects'][0]['description'] == '红衣'
                        assert saved['waiting_scene_ids'] == []
                release.set()
                for _ in range(150):
                    await worker.tick()
                    state = (await client.get(path, params=query)).raise_for_status().json()['data']
                    if action == 'sync':
                        task_id = start['runs'][0]['task_id']
                        status = await client.get(f'http://test/api/v1/film/tasks/{task_id}/status')
                        if status.raise_for_status().json()['data']['status'] != 'succeeded':
                            await asyncio.sleep(.05)
                            continue
                    if not state['waiting_scene_ids'] and all(run['review_status'] == 'passed' for run in state['runs']):
                        break
                    await asyncio.sleep(.05)
                else:
                    pytest.fail('场次任务未能按期完成')
                assert not state['waiting_scene_ids']
                assert all(run['review_status'] == 'passed' for run in state['runs'])
                if action == 'started':
                    assert (await client.post(path + '/sync', params=query, json={
                        **sync, 'version': waiting['version']})).status_code == 409
                    # 前场完成并启动后场，旧的撤权决定不能撤掉刚生成的成果。
                    assert (await client.put(path + '/context', params=query, json=change)).status_code == 409
                    latest = (await client.get(path, params=query)).raise_for_status().json()['data']
                    assert latest['runs'] == state['runs']
                    assert latest['contexts']['2']['objects'][0]['description'] == ''
                if action == 'keep':
                    # 前后场都已有成果时，另一成员的确认和回执重放也不撤下它们。
                    await confirm_unrelated(second)
                if action == 'same':
                    # 本场仍适用，全章改为指定场次不能改写授权时记录的范围。
                    assert state['runs'][1]['shooting_notes'][0].get('scene_ids') is None
                    assert state['shooting_notes'][0]['scene_ids'] == ['0', '2']
                if action == 'late':
                    assert (await client.put(path + '/context', params=query, json=change)).status_code == 409
                    assert (await client.get(path, params=query)).json()['data']['runs'] == state['runs']
                expected = ['0', '2'] if action in ('keep', 'started', 'same', 'late') else ['0']
                if action == 'sync':
                    expected = []
                assert [run['scene_id'] for run in state['runs']] == expected
                assert calls.count('挥手。') == int('2' in expected)
                replay = await asyncio.gather(*(client.post(path + '/generate', params=query, json=body) for _ in range(2)))
                for response in replay:
                    assert response.raise_for_status().json()['data']['runs'] == state['runs']
                if action == 'legacy':
                    assert not state['waiting_scene_ids'] and not calls.count('挥手。')
                    fresh = {**body, 'request_id': str(uuid4())}
                    accepted = await client.post(path + '/generate', params=query, json=fresh)
                    assert '2' in accepted.raise_for_status().json()['data']['retained_scene_ids']
                    for _ in range(100):
                        await worker.tick()
                        latest = (await client.get(path, params=query)).raise_for_status().json()['data']
                        if latest['runs'][-1]['review_status'] == 'passed':
                            break
                        await asyncio.sleep(.05)
                    assert calls.count('挥手。') == 1
                if action == 'started':
                    # 旧授权核对不能在首次交付前后改写已生效的后场。
                    payload = {'revision': state['revision'], 'task_ids': [run['task_id'] for run in state['runs']]}
                    stale, commit = await asyncio.gather(
                        client.put(path + '/context', params=query, json=change),
                        client.post(path + '/deliver', params=query, json=payload))
                    assert stale.status_code == 409
                    receipt = commit.raise_for_status().json()['data']
                    assert receipt['canvas_id'] == state['canvas_id']
                    assert (await client.put(path + '/context', params=query, json=change)).status_code == 409
                    latest = (await client.get(path, params=query)).raise_for_status().json()['data']
                    assert latest['delivered_tasks'] == {run['scene_id']: run['task_id'] for run in state['runs']}
                    doc = (await client.get('generation-canvases/' + receipt['canvas_id'], params=query)).json()['data']['document']
                    assert '红衣' not in json.dumps(doc, ensure_ascii=False)
    finally:
        release.set()
        app.dependency_overrides.pop(get_db, None)
        await asyncio.to_thread(worker.text_pool.shutdown, wait=True)
        await engine.dispose()


@pytest.mark.integration
@pytest.mark.asyncio
async def test_shared_notes_follow_window_and_revision():
    """逐条修改重叠解释，接管和并发重试均不覆盖其他输入。"""
    engine = create_async_engine(isolated_database_url())
    sessions = async_sessionmaker(engine, expire_on_commit=False)

    async def database():
        async with sessions.begin() as session:
            yield session

    project, chapter = uuid4().hex, uuid4().hex
    app.dependency_overrides[get_db] = database
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test/api/v1/studio/') as client:
            (await client.post('projects', json={'id': project, 'name': project, 'style': '真人都市'})).raise_for_status()
            raw = '小雨。小雨。'
            (await client.post('chapters', json={'id': chapter, 'project_id': project, 'title': '小雨',
                                                 'index': 1, 'raw_text': raw})).raise_for_status()
            query = {'project_id': project}
            path = f'chapters/{chapter}/storyboard-drafts/{uuid4()}'
            edit = {'revision': 0, 'source_version': sha256(raw.encode()).hexdigest(), 'stage': 'configure',
                    'scenes': [{'id': key, 'title': key, 'span': {'start': i * 3, 'end': i * 3 + 3}}
                               for i, key in enumerate(['a', 'b'])]}
            (await client.put(path, params=query, json=edit)).raise_for_status()
            other = f'chapters/{chapter}/storyboard-drafts/{uuid4()}'
            (await client.put(other, params=query, json=edit)).raise_for_status()
            old, new = [{'X-Storyboard-Window': str(uuid4())} for _ in range(2)]
            opened = await client.post(path + '/editor', params=query, headers=old, json={'action': 'open'})

            async def read():
                return (await client.get(path, params=query)).raise_for_status().json()['data']

            async def save(window, revision, notes):
                return await client.put(path + '/context', params=query, headers=window, json={
                    'revision': revision, 'scene_id': 'a', 'scope': 'shared_notes', 'shooting_notes': notes})

            initial = [{'id': uuid4().hex, 'text': key, 'scope': {'start': 1, 'end': 5}} for key in ['柔光', '低机位']]
            (await save(old, (await read())['revision'], initial)).raise_for_status()
            before = await read()
            revision = before['revision']
            first, second = before['shooting_notes']
            take = {'action': 'take', 'epoch': opened.raise_for_status().json()['data']['epoch']}
            (await client.post(path + '/editor', params=query, headers=new, json=take)).raise_for_status()
            changed = [{**first, 'excluded': ['a']}, second]
            stale, current = await asyncio.gather(save(old, revision, [first]), save(new, revision, changed))
            assert stale.status_code == 409
            current.raise_for_status()
            assert (await save(new, revision, changed)).status_code == 409
            saved = await read()
            assert saved['shooting_notes'] == changed
            one, two = await asyncio.gather(save(new, saved['revision'], [{**changed[0], 'text': '暖光'}, second]),
                                            save(new, saved['revision'], [changed[0], {**second, 'text': '平视'}]))
            assert sorted([one.status_code, two.status_code]) == [200, 409]
            winner = one if one.is_success else two
            assert (await read())['shooting_notes'] == winner.json()['data']['shooting_notes']

            state = await read()
            manual = state['shooting_notes']
            batch = [{**second, 'id': uuid4().hex, 'text': text, 'source': 'check'} for text in ['淡入', '远景']]
            proposal = manual + batch
            modified = [manual[0], {**manual[1], 'text': '抬头'}]
            revision = state['revision']
            accepted, edited = await asyncio.gather(save(new, revision, proposal), save(new, revision, modified))
            assert sorted([accepted.status_code, edited.status_code]) == [200, 409]
            assert (await save(new, revision, proposal)).status_code == 409
            latest = await read()
            assert latest['shooting_notes'] == (proposal if accepted.is_success else modified)
            if edited.is_success:
                retry = modified + batch
                (await save(new, latest['revision'], retry)).raise_for_status()
                assert (await save(new, latest['revision'], retry)).status_code == 409
                assert (await read())['shooting_notes'] == retry
            assert not (await client.get(other, params=query)).raise_for_status().json()['data']['shooting_notes']
    finally:
        app.dependency_overrides.pop(get_db, None)
        await engine.dispose()


@pytest.mark.integration
@pytest.mark.asyncio
async def test_concurrent_appearance_merge():
    engine = create_async_engine(isolated_database_url())
    sessions = async_sessionmaker(engine, expire_on_commit=False)

    async def database():
        async with sessions.begin() as session:
            yield session

    project, chapter = uuid4().hex, uuid4().hex
    app.dependency_overrides[get_db] = database
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test/api/v1/studio/') as client:
            (await client.post('projects', json={'id': project, 'name': project, 'style': '真人都市'})).raise_for_status()
            raw = '青年。少年。'
            (await client.post('chapters', json={'id': chapter, 'project_id': project, 'title': '合并',
                                                 'index': 1, 'raw_text': raw})).raise_for_status()
            path = f'chapters/{chapter}/storyboard-drafts/{uuid4()}'
            query = {'project_id': project}
            edit = {'revision': 0, 'source_version': sha256(raw.encode()).hexdigest(), 'stage': 'configure',
                    'scenes': [{'id': key, 'title': key, 'span': {'start': i * 3, 'end': i * 3 + 3}}
                               for i, key in enumerate(['a', 'b'])]}
            (await client.put(path, params=query, json=edit)).raise_for_status()

            async def read():
                return (await client.get(path, params=query)).raise_for_status().json()['data']

            async def add(scene, name, original=None):
                body = {'revision': (await read())['revision'], 'scene_id': scene, 'scope': 'object',
                        'object_action': 'add', 'object_kind': 'character', 'object_id': 'obj',
                        'object_name': name, 'choices': {'obj': None}}
                if original:
                    body.update(story_ids={'obj': original['id']}, appearance_id=original['appearance_id'])
                else:
                    body.update(appearance_name='少年', appearance_description=name, expected_impact={})
                response = await client.put(path + '/context', params=query, json=body)
                return response.raise_for_status().json()['data']['contexts'][scene]['objects'][-1]

            source = await add('a', '林渡')
            second = await add('b', '小林', source)
            target = await add('a', '林医生')
            before = await read()
            version = before['revision']
            body = {'revision': version, 'decisions': {}, 'group_changes': {
                row['id']: {'story_id': target['id'], 'task_id': None, 'appearance_name': '少年'}
                for row in [source, second]}}

            async def merge():
                return await client.post(path + '/cross-scene-objects', params=query, json=body)

            merged, renamed = await asyncio.gather(merge(), client.patch(
                path + '/story-names/' + target['id'], params=query, json={'revision': version, 'name': '林大夫'}))
            assert sorted([merged.status_code, renamed.status_code]) == [200, 409]
            current = await read()
            assert current['revision'] == version + 1
            if renamed.is_success:
                assert current['contexts'] == before['contexts']
                assert current['appearances'] == before['appearances']
                assert current['story_names'] == {**before['story_names'], target['id']: '林大夫'}
                body['revision'] = current['revision']
                (await merge()).raise_for_status()
                current = await read()
            assert source['id'] not in current['story_names']
            assert source['id'] not in current['appearances']
            assert current['contexts']['a']['objects'][1] == target
            key = current['contexts']['a']['objects'][0]['appearance_id']
            assert key != target['appearance_id']
            for scene, row in [('a', source), ('b', second)]:
                assert current['contexts'][scene]['objects'][0] == {
                    **row, 'story_id': target['id'], 'appearance_id': key}
            assert current['appearances'][target['id']] == {
                target['appearance_id']: {'name': '少年', 'description': '林医生'},
                key: {'name': '少年', 'description': '林渡'}}
    finally:
        app.dependency_overrides.pop(get_db, None)
        await engine.dispose()


@pytest.mark.integration
@pytest.mark.asyncio
async def test_partial_organization_undo(monkeypatch):
    """真实 Worker 提出十八项独立建议，换窗后仅撤销仍有效的十五项。 """
    import json
    from langchain_core.language_models.chat_models import BaseChatModel
    from langchain_core.messages import AIMessage
    from langchain_core.outputs import ChatGeneration, ChatResult
    from app import task_worker

    class ExternalModel(BaseChatModel):
        @property
        def _llm_type(self):
            return 'undo-test'

        def _generate(self, messages, stop=None, run_manager=None, **kwargs):
            members = json.loads(messages[1].content)['organization_members']
            groups = [{'members': [item['id'] for item in members if item['excerpt'] == text], 'evidence': text}
                      for text in parts]
            return ChatResult(generations=[ChatGeneration(message=AIMessage(content=json.dumps({'groups': groups})))])

    monkeypatch.setattr(task_worker, 'build_langchain_chat', lambda **_: ExternalModel())
    engine = create_async_engine(isolated_database_url())
    sessions = async_sessionmaker(engine, expire_on_commit=False)

    async def database():
        async with sessions.begin() as session:
            yield session

    project, chapter = uuid4().hex, uuid4().hex
    app.dependency_overrides[get_db] = database
    worker = task_worker.TaskWorker(sessions)
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test/api/v1/studio/') as client, _default_model(client):
            (await client.post('projects', json={'id': project, 'name': project, 'style': '真人都市'})).raise_for_status()
            parts = [f'第{i:02d}号旅客拿起旅行箱。' for i in range(18)]
            source = ''.join(parts)
            raw = source * 2
            (await client.post('chapters', json={'id': chapter, 'project_id': project, 'title': '核对',
                                                 'index': 1, 'raw_text': raw})).raise_for_status()
            query = {'project_id': project}
            path = f'chapters/{chapter}/storyboard-drafts/{uuid4()}'
            edit = {'revision': 0, 'source_version': sha256(raw.encode()).hexdigest(), 'stage': 'configure',
                    'scenes': [{'id': key, 'title': key, 'span': {'start': n * len(source), 'end': (n+1) * len(source)}}
                               for n, key in enumerate('ab')]}
            draft = (await client.put(path, params=query, json=edit)).raise_for_status().json()['data']
            client.headers['X-Storyboard-Window'] = str(uuid4())
            opened = await client.post(path + '/editor', params=query, json={'action': 'open'})

            async def overview():
                return (await client.get(path + '/cross-scene-objects', params=query)).raise_for_status().json()['data']

            async def change(scene_id, key, scope='object', **kwargs):
                payload = dict(revision=draft['revision'], scene_id=scene_id, scope=scope, object_id=key,
                               choices={key: None}, **kwargs)
                return (await client.put(path + '/context', params=query, json=payload)).raise_for_status().json()['data']

            for scene in 'ab':
                for text in parts:
                    start = source.index(text)
                    draft = await change(scene, 'new', object_kind='character', object_action='add',
                                         object_name=scene + text[:4], object_span={'start': start, 'end': start+len(text)})
            before = await overview()
            run = {'revision': draft['revision'], 'request_id': str(uuid4()),
                   'members': {item['candidate']['id']: item['task_id'] for item in before['items']}}
            (await client.post(path + '/object-organization', params=query, json=run)).raise_for_status()
            for _ in range(120):
                await worker.tick()
                if (report := (await overview())['report']):
                    break
                await asyncio.sleep(.04)
            assert report
            changes = {item['id']: {'task_id': item['task'], 'story_id': item['target'], 'appearance_id': item['look']}
                       for item in report['entries'] if item['reason'] == 'suggestion'}
            assert len(changes) == 18
            apply = {'revision': draft['revision'], 'report_id': report['id'], 'expected_impact': {},
                     'decisions': {}, 'group_changes': changes}
            draft = (await client.post(path + '/cross-scene-objects', params=query, json=apply)).raise_for_status().json()['data']
            for key in list(changes)[:2]:
                draft = await change('b', key, object_action='refresh', object_description='人工保留')
            deleted = list(changes)[2]
            draft = await change('b', deleted, 'remove_object')
            plan = (await overview())['undo']
            assert plan and (plan['count'], plan['skipped']) == (15, 3)
            assert {item['name'] for item in plan['items'] if item['reason']} == {'b第00号', 'b第01号', 'b第02号'}
            assert all(item['scene'] == 'b' for item in plan['items'])
            body = {'id': plan['id'], 'revision': draft['revision'], 'expected_impact': {}}
            new = {'X-Storyboard-Window': str(uuid4())}
            take = {'action': 'take', 'epoch': opened.raise_for_status().json()['data']['epoch']}
            (await client.post(path + '/editor', params=query, headers=new, json=take)).raise_for_status()
            url = path + '/undo-organization'
            responses = await asyncio.gather(*(client.post(url, headers=headers, params=query, json=body)
                                               for headers in ({}, new, new)))
            assert responses[0].status_code == 409
            assert sorted(response.status_code for response in responses) == [200, 409, 409]
            latest = (await client.get(path, params=query)).raise_for_status().json()['data']['contexts']['b']['objects']
            assert len(latest) == 17 and all(item['id'] != deleted for item in latest)
            assert all(item['description'] == '人工保留' and item['story_id'] for item in latest[:2])
            assert all(not item['story_id'] for item in latest[2:])
            assert not (await overview())['undo']
    finally:
        app.dependency_overrides.pop(get_db, None)
        await asyncio.to_thread(worker.text_pool.shutdown, wait=True)
        await engine.dispose()


@pytest.mark.integration
@pytest.mark.asyncio
async def test_parallel_extraction_reserves_operation_budget(monkeypatch):
    """补查、两场提取和整理共四次。接管与重放都不能为修正重置额度。"""
    import json
    from threading import Event

    from langchain_core.language_models.chat_models import BaseChatModel
    from langchain_core.messages import AIMessage
    from langchain_core.outputs import ChatGeneration, ChatResult

    from app import task_worker
    from app.services.directing import task_budget

    monkeypatch.setitem(task_budget.OPERATION_LIMITS, 'requests', 4)
    monkeypatch.setitem(task_budget.OPERATION_LIMITS, 'output', 100_000)
    release = Event()
    received = []
    analysis_calls = []
    parts = ['林甲左眉有疤。', '林乙左眉有疤。']

    class ExternalModel(BaseChatModel):
        @property
        def _llm_type(self):
            return 'parallel-test'

        def bind_tools(self, tools, **kwargs):
            return self.bind(tools=tools)

        def _generate(self, messages, stop=None, run_manager=None, **kwargs):
            args = json.loads(messages[1].content)
            cap = kwargs['max_tokens']
            if 'raw_text' in args:
                analysis_calls.append('supplement')
                result = {'classifications': [{'excerpt': raw, 'category': '剧情正文'}]}
            elif 'division_baseline' in args:
                analysis_calls.append('division')
                result = {'scenes': [{'title': '相遇', 'excerpt': raw, 'purpose': '揭示身份'}]}
            elif 'chapter_scenes' in args:
                received.append(('clues', cap))
                result = {'clues': []}
            elif 'organization_members' in args or 'organization_repair' in args:
                received.append(('organize', cap))
                result = {'groups': []}
            else:
                text = args['script_text']
                received.append((text, cap))
                assert release.wait(20)
                result = {'objects': [{'name': text[:2], 'kind': 'character', 'excerpt': text}]}
            message = AIMessage(content=json.dumps(result), response_metadata={'finish_reason': 'stop'}, usage_metadata={
                'input_tokens': 500, 'output_tokens': 100, 'total_tokens': 600})
            return ChatResult(generations=[ChatGeneration(message=message)])

    monkeypatch.setattr(task_worker, 'build_langchain_chat', lambda **_: ExternalModel())
    engine = create_async_engine(isolated_database_url())
    sessions = async_sessionmaker(engine, expire_on_commit=False)

    async def database():
        async with sessions.begin() as session:
            yield session

    app.dependency_overrides[get_db] = database
    worker = task_worker.TaskWorker(sessions)
    project, chapter = uuid4().hex, uuid4().hex
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test/api/v1/studio/') as client, _default_model(client):
            (await client.post('projects', json={'id': project, 'name': project, 'style': '真人都市'})).raise_for_status()
            raw = ''.join(parts)
            (await client.post('chapters', json={'id': chapter, 'project_id': project, 'title': '雨中',
                                                 'index': 1, 'raw_text': raw})).raise_for_status()
            query = {'project_id': project}
            path = f'chapters/{chapter}/storyboard-drafts/{uuid4()}'
            edit = {'revision': 0, 'source_version': sha256(raw.encode()).hexdigest(), 'stage': 'configure',
                    'scenes': [{'id': key, 'title': key, 'span': {'start': raw.index(text), 'end': raw.index(text)+len(text)}}
                               for key, text in zip('ab', parts, strict=True)]}
            draft = (await client.put(path, params=query, json=edit)).raise_for_status().json()['data']
            old, new = [{'X-Storyboard-Window': str(uuid4())} for _ in range(2)]
            opened = await client.post(path + '/editor', params=query, headers=old, json={'action': 'open'})
            body = dict(revision=draft['revision'], request_id=str(uuid4()), targets=dict.fromkeys('ab'))

            async def submit(window):
                return await client.post(path + '/object-batch', params=query, headers=window, json=body)

            async def until(done):
                for _ in range(100):
                    await worker.tick()
                    state = (await client.get(path, params=query)).raise_for_status().json()['data']
                    if done(state):
                        return state
                    await asyncio.sleep(.05)
                pytest.fail(str((received, state['object_task_statuses'], state['organization_tasks'])))

            for response in await asyncio.gather(submit(old), submit(old)):
                response.raise_for_status()
            pending = await until(lambda _: len(received) >= 3)
            assert received[0][0] == 'clues'
            assert sorted(name for name, _ in received[1:]) == sorted(parts)
            assert all(cap > 0 for _, cap in received)
            assert sum(cap for _, cap in received[1:]) <= 99_900
            take = {'action': 'take', 'epoch': opened.raise_for_status().json()['data']['epoch']}
            (await client.post(path + '/editor', params=query, headers=new, json=take)).raise_for_status()
            (await submit(new)).raise_for_status()
            # 同章另一份划分与在途提取独立计费，相同划分请求只受理一次。
            analysis = f'chapters/{chapter}/storyboard-drafts/{uuid4()}/analysis'
            division = {**edit, 'stage': 'division', 'scenes': []}
            submissions = await asyncio.gather(*(client.post(analysis, params=query, json=division) for _ in range(2)))
            first, replay = [response.raise_for_status().json()['data'] for response in submissions]
            assert first['task_id'] == replay['task_id']
            release.set()
            final = await until(lambda state: 'failed' in state['organization_tasks'].values())
            assert final['object_task_ids'] == pending['object_task_ids']
            assert final['object_task_statuses'] == dict.fromkeys('ab', 'succeeded')
            task, = final['organization_tasks']
            result = await client.get(f'http://test/api/v1/film/tasks/{task}/result')
            assert '操作总预算' in result.raise_for_status().json()['data']['result']['stop_reason']
            assert len(received) == 4 and received[-1][0] == 'organize'
            for _ in range(100):
                await worker.tick()
                saved = (await client.get(analysis, params=query)).raise_for_status().json()['data']
                if saved['status'] in ('succeeded', 'failed'):
                    break
                await asyncio.sleep(.05)
            assert saved['task_id'] == first['task_id']
            assert [scene['title'] for scene in saved['candidates']] == ['相遇'], saved
            assert analysis_calls == ['supplement', 'division']
    finally:
        release.set()
        await asyncio.gather(*worker.jobs.values(), return_exceptions=True)
        app.dependency_overrides.pop(get_db, None)
        await asyncio.to_thread(worker.text_pool.shutdown, wait=True)
        await engine.dispose()

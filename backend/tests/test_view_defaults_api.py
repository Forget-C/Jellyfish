"""视角默认图通过图片公开接口维护。"""
import pytest
from tests.test_project_cover_api import PNG
from tests.test_image_source_assets_api import image_storage
from tests.directing.test_api import client_for
from tests.directing.test_store import database


@pytest.fixture(autouse=True)
def stored_portrait(monkeypatch):
    async def download(*, key, max_bytes=None):
        return PNG[:max_bytes]
    monkeypatch.setattr('app.core.storage.download_file', download)


@pytest.mark.asyncio
@pytest.mark.parametrize('kind', ['actor', 'character', 'scene', 'prop', 'costume'])
async def test_view_default_is_stable_and_independent_of_primary(tmp_path, kind):
    async with database(tmp_path) as sessions, client_for(sessions) as client:
        endpoint = f'/api/v1/studio/entities/{kind}'
        created = await client.post(endpoint, json={'id': 'subject', 'name': '默认图对象', 'project_id': 'p1'})
        assert created.status_code == 201, created.text
        images = endpoint + '/subject/images'
        initial = await client.post(images, json={'view_angle': 'LEFT', 'file_id': 'image1'})
        if kind == 'character':
            assert initial.status_code == 409 and '角色档案照已停写' in initial.text
            assert not (await client.get(images)).json()['data']['items']
            return
        first = initial.json()['data']
        assert first['is_view_default'] is True
        second = (await client.post(images, json={'view_angle': 'LEFT', 'file_id': 'image1'})).json()['data']
        assert second['is_view_default'] is False
        choice = {'is_view_default': True}
        if kind == 'actor':
            choice['expected_choice'] = {'file_id': 'image1', 'view_angle': 'LEFT', 'view_default': first['id']}
        selected = await client.patch(f"{images}/{second['id']}", json=choice)
        assert selected.status_code == 200, selected.text
        rows = (await client.get(images)).json()['data']['items']
        assert [row['id'] for row in rows if row['is_view_default']] == [second['id']]
        assert next(row for row in rows if row['id'] == first['id'])['is_primary'] is True
        assert (await client.patch(f"{images}/{second['id']}", json={'view_angle': 'BACK'})).status_code == 422
        assert (await client.patch(f"{images}/{second['id']}", json={'is_view_default': False})).status_code == 422
        member = f"{images}/{second['id']}"
        if kind == 'actor':
            member += '?review=' + (await client.get(member + '/removal')).json()['data']['review']
        await client.delete(member)
        rows = (await client.get(images)).json()['data']['items']
        assert next(row for row in rows if row['id'] == first['id'])['is_view_default'] is True


@pytest.mark.asyncio
async def test_generation_cannot_overwrite_an_existing_picture(tmp_path):
    async with database(tmp_path) as sessions, client_for(sessions) as client:
        from app.api.v1.routes.studio.generation_tasks import router
        client._transport.app.include_router(router, prefix='/api/v1/studio/generation-tasks')
        await client.post('/api/v1/studio/entities/actor', json={'id': 'subject', 'name': '演员'})
        image = (await client.post('/api/v1/studio/entities/actor/subject/images', json={'file_id': 'image1'})).json()['data']
        response = await client.post(f"/api/v1/studio/generation-tasks/actors/subject/slots/{image['id']}/tasks", json={
            'execution_prompt': '新图', 'operation_input': {'kind': 'image_generation', 'count': 1}})
        assert response.status_code == 409, response.text


@pytest.mark.asyncio
async def test_local_edit_render_uses_new_record_in_source_angle(tmp_path, monkeypatch):
    from app.core import storage
    async def file_info(*, key):
        return storage.StoredFileInfo(key=key, url='unused')
    monkeypatch.setattr(storage, 'get_file_info', file_info)
    async with database(tmp_path) as sessions, client_for(sessions) as client:
        from app.api.v1.routes.studio.generation_prompts import router
        client._transport.app.include_router(router, prefix='/api/v1/studio/generation-prompts')
        await client.post('/api/v1/studio/entities/actor', json={'id': 'subject', 'name': '演员', 'supplementary_info': '短发'})
        images = '/api/v1/studio/entities/actor/subject/images'
        original = (await client.post(images, json={'file_id': 'image1', 'view_angle': 'LEFT'})).json()['data']
        target = (await client.post(images, json={'view_angle': 'LEFT'})).json()['data']
        options = {'mode': 'edit', 'edit_instruction': '修改背景', 'references': [{'file_id': 'image1', 'role': 'design'}]}
        response = await client.post(f"/api/v1/studio/generation-prompts/assets/actor/subject/slots/{target['id']}/render", json=options)
        assert response.status_code == 200, response.text
        assert response.json()['data']['recommended_media']['references'][0]['file_id'] == 'image1'
        wrong = (await client.post(images, json={'view_angle': 'BACK'})).json()['data']
        assert (await client.post(f"/api/v1/studio/generation-prompts/assets/actor/subject/slots/{wrong['id']}/render", json=options)).status_code == 422
        rows = (await client.get(images)).json()['data']['items']
        assert next(row for row in rows if row['id'] == original['id'])['file_id'] == 'image1'


@pytest.mark.asyncio
async def test_mysql_concurrent_first_images_have_one_default(image_storage):
    import asyncio
    from uuid import uuid4
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
    from tests.services.test_task_mysql import isolated_database_url
    from app.models.studio import FileItem
    engine = create_async_engine(isolated_database_url(), isolation_level="READ COMMITTED")
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    identity = uuid4().hex
    file_id = None
    try:
        async with client_for(sessions) as client:
            uploaded = await client.post("/api/v1/studio/files/upload", files={"file": ("actor.png", PNG, "image/png")})
            uploaded.raise_for_status()
            file_id = uploaded.json()["data"]["id"]
            base = f'/api/v1/studio/entities/actor/{identity}'
            await client.post('/api/v1/studio/entities/actor', json={'id': identity, 'name': identity})
            responses = await asyncio.gather(*(client.post(base + '/images', json={'view_angle': 'LEFT', 'file_id': file_id}) for _ in range(2)))
            assert all(response.status_code == 201 for response in responses), [r.text for r in responses]
            rows = (await client.get(base + '/images')).json()['data']['items']
            assert sum(row['is_view_default'] for row in rows) == 1
            review = (await client.get(base + "/removal")).json()["data"]["review"]
            (await client.delete(base, params={"review": review})).raise_for_status()
    finally:
        async with sessions.begin() as db:
            from sqlalchemy import delete
            await db.execute(delete(FileItem).where(FileItem.id == file_id))
        await engine.dispose()


@pytest.mark.asyncio
async def test_new_object_generation_rejects_candidate_mode(tmp_path):
    async with database(tmp_path) as sessions, client_for(sessions) as client:
        from app.api.v1.routes.studio.generation_tasks import router
        client._transport.app.include_router(router, prefix='/api/v1/studio/generation-tasks')
        await client.post('/api/v1/studio/entities/actor', json={'id': 'subject', 'name': '演员'})
        image = (await client.post('/api/v1/studio/entities/actor/subject/images', json={})).json()['data']
        response = await client.post(f"/api/v1/studio/generation-tasks/actors/subject/slots/{image['id']}/tasks", json={
            'execution_prompt': '局部修改', 'operation_input': {'kind': 'image_generation', 'save_as_candidate': True}})
        assert response.status_code == 422, response.text


@pytest.mark.asyncio
@pytest.mark.parametrize('kind', ['actor', 'scene', 'prop', 'costume', 'character'])
async def test_angle_correction_checks_both_defaults_and_file(tmp_path, kind):
    async with database(tmp_path) as sessions, client_for(sessions) as client:
        endpoint = f'/api/v1/studio/entities/{kind}'
        await client.post(endpoint, json={'id': 'subject', 'name': '校正', 'project_id': 'p1'})
        images = endpoint + '/subject/images'
        if kind == 'character':
            rejected = await client.patch(images + '/1', json={'view_angle': 'LEFT'})
            assert rejected.status_code == 409 and '角色档案照已停写' in rejected.text
            return

        async def add(angle):
            response = await client.post(images, json={'view_angle': angle, 'file_id': 'image1'})
            return response.json()['data']['id']

        source, target = await add('FRONT'), await add('LEFT')
        url = f'{images}/{source}'
        expected = dict(view_angle='FRONT', file_id='image1', source_default=source, target_default=target)
        body = dict(view_angle='LEFT', expected=expected)
        if kind != 'actor':
            assert (await client.patch(url, json=body)).status_code == 422
            return
        for field in expected:
            stale = {**expected, field: None if field.endswith('default') else 'BACK'}
            assert (await client.patch(url, json={**body, 'expected': stale})).status_code == 409
        for invalid in [dict(is_primary=True), dict(view_angle=None), dict(view_angle='RIGHT'), dict(expected={})]:
            assert (await client.patch(url, json={**body, **invalid})).status_code == 422
        result = await client.patch(url, json=body)
        assert result.status_code == 200, result.text
        assert result.json()['data']['is_primary']
        assert not result.json()['data']['is_view_default']


@pytest.mark.asyncio
async def test_actor_choices_require_current_preview(tmp_path):
    async with database(tmp_path) as sessions, client_for(sessions) as client:
        actors = '/api/v1/studio/entities/actor'
        await client.post(actors, json={'id': 'subject', 'name': '演员'})
        images = actors + '/subject/images'
        first, second, third = [(await client.post(images, json={'file_id': 'image1'})).json()['data']
                                for _ in range(3)]
        expected = {'file_id': 'image1', 'view_angle': 'FRONT', 'primary': first['id']}
        target = f"{images}/{second['id']}"
        for preview in [None, {}, {**expected, 'primary': True}]:
            result = await client.patch(target, json={'is_primary': True, 'expected_choice': preview})
            assert result.status_code == 422, result.text
        assert (await client.patch(target, json={'is_primary': True})).status_code == 422
        change = {'is_primary': True, 'expected_choice': expected}
        assert (await client.patch(target, json=change)).status_code == 200
        assert (await client.patch(f"{images}/{third['id']}", json=change)).status_code == 409
        view = {'is_view_default': True, 'expected_choice': {
            'file_id': 'image1', 'view_angle': 'FRONT', 'view_default': first['id'],
        }}
        assert (await client.patch(f"{images}/{third['id']}", json=view)).status_code == 200
        assert (await client.patch(target, json=view)).status_code == 409
        rows = (await client.get(images)).json()['data']['items']
        assert [row['id'] for row in rows if row['is_primary']] == [second['id']]
        assert [row['id'] for row in rows if row['is_view_default']] == [third['id']]


@pytest.mark.asyncio
async def test_actor_append_never_overrides_existing_choices(tmp_path):
    async with database(tmp_path) as sessions, client_for(sessions) as client:
        actors = '/api/v1/studio/entities/actor'
        await client.post(actors, json={'id': 'subject', 'name': '演员'})
        images = actors + '/subject/images'
        flags = {'file_id': 'image1', 'is_primary': True, 'is_view_default': True}
        first = (await client.post(images, json=flags)).json()['data']
        second = (await client.post(images, json=flags)).json()['data']
        assert first['is_primary'] and first['is_view_default']
        assert not second['is_primary'] and not second['is_view_default']

"""画布按项引用文件，不将本次引用转成独立项目归属。"""
from uuid import uuid4

import pytest

from app.core.identity import Principal, SingleUserIdentityProvider, TenantMembership, UserIdentity
from app.models.studio import FileItem
from tests.test_generation_canvas_api import canvas_client, canvas_file_store  # noqa: F401


async def save_free_canvas(client, cards):
    canvas_id = str(uuid4())
    draft = f'/canvases/drafts/{canvas_id}'
    document = (await client.get(draft)).json()['data']['document']
    document['cards'] = cards
    saved = await client.put(draft, json={'request_id': 'create', 'expected_revision': 0, 'document': document})
    assert saved.status_code == 200, saved.text
    return canvas_id


@pytest.mark.asyncio
@pytest.mark.parametrize('lose_source', [False, True])
async def test_free_canvas_reference_never_grants_file_access(canvas_client, monkeypatch, lose_source):
    admin = SingleUserIdentityProvider.current
    async def current(self):
        return Principal(user=UserIdentity(user_id='author', display_name='Author'),
                         membership=TenantMembership(tenant_id='default', is_tenant_admin=False))

    monkeypatch.setattr(SingleUserIdentityProvider, 'current', current)
    client = canvas_client
    cards = []
    for label in ('selected', 'other'):
        response = await client.post('/files/upload', files={'file': ('same.png', label.encode(), 'image/png')},
                                     data={'usage_kind': 'generation_upload'})
        assert response.status_code == 201, response.text
        cards.append({'id': label, 'type': 'content.image', 'file_id': response.json()['data']['id']})
    source = await save_free_canvas(client, cards)
    original = (await client.get(f'/canvases/{source}')).json()['data']['document']
    file_id = cards[0]['file_id']
    file_url = f'/files/{file_id}'
    targets = await client.get(file_url + '/projects')
    assert targets.status_code == 403, targets.text
    denied = await client.put(file_url + '/projects/p', params={'request_id': str(uuid4())})
    assert denied.status_code == 403 and source not in denied.text

    target = await save_free_canvas(client, cards[:1])
    target_url = f'/canvases/{target}'
    target_doc = (await client.get(target_url)).json()['data']['document']
    assert [card['file_id'] for card in target_doc['cards']] == [file_id]
    detail = (await client.get(file_url)).json()['data']
    assert {row['canvas_id'] for row in detail['canvas_locations']} == {source, target}
    outputs = target_url + '/cards/selected/outputs'
    assert (await client.get(outputs)).json()['data']['outputs'][0]['available']
    if lose_source:
        binding = {'canvas_id': target, 'card_id': 'selected', 'port_id': 'image', 'position': 0}
        target_doc['cards'].append({'id': 'model', 'type': 'model.image', 'input_bindings': [
            {'id': 'reference', 'source': binding, 'input_port': 'image'}]})
        target_doc['edges'] = [{'id': 'edge', 'source_card': 'selected', 'source_port': 'image',
                                'target_card': 'model', 'target_port': 'image'}]
        target_doc['input_order'] = {'model': {'image': ['edge']}}
        bound = await client.put(target_url, json={'request_id': 'bind', 'expected_revision': 1, 'document': target_doc})
        assert bound.status_code == 200, bound.text
        compile_url = target_url + '/cards/model/compile'
        assert (await client.get(compile_url)).json()['data']['media']
        async with client.canvas_sessions.begin() as db:
            item = await db.get(FileItem, file_id)
            item.owner_user_id = 'another-author'
        assert (await client.get(file_url)).status_code == 404
        assert (await client.get(file_url + '/download')).status_code == 404
        compiled = (await client.get(compile_url)).json()['data']
        assert not compiled['can_run'] and compiled['media'] == []
        assert any(item['code'] == 'OUTPUT_MISSING' for item in compiled['diagnostics'])
        assert not (await client.get(outputs)).json()['data']['outputs'][0]['available']
        return

    target_doc['cards'] = []
    released = await client.put(target_url, json={'request_id': 'release', 'expected_revision': 1, 'document': target_doc})
    assert released.status_code == 200, released.text
    detail = (await client.get(file_url)).json()['data']
    assert [row['canvas_id'] for row in detail['canvas_locations']] == [source]
    assert (await client.get(f'/canvases/{source}')).json()['data']['document'] == original
    monkeypatch.setattr(SingleUserIdentityProvider, "current", admin)
    assert (await client.delete(file_url)).status_code == 409


@pytest.mark.asyncio
async def test_project_canvas_reuses_only_already_shared_original(canvas_client, monkeypatch):
    """两个项目已有同一原件的授权时，内容卡仅增加本卡使用。"""
    from app.core import storage
    from tests.canvas_urls import canvas_url, seed_scene_canvas

    client = canvas_client
    objects = {}

    async def upload(*, key, data, **kwargs):
        objects[key] = data if isinstance(data, bytes) else data.read()

    async def head(*, key):
        return storage.StoredFileInfo(key=key, url='unused', size=len(objects[key]), content_type='image/png')

    monkeypatch.setattr(storage, 'upload_file', upload)
    monkeypatch.setattr(storage, 'get_file_info', head)
    cards = []
    for label in ('shared', 'private'):
        response = await client.post('/files/upload', files={'file': ('same.png', label.encode(), 'image/png')},
                                     data={'project_id': 'p', 'usage_kind': 'generation_upload'})
        assert response.status_code == 201, response.text
        cards.append({'id': label, 'type': 'content.image', 'file_id': response.json()['data']['id']})
    # 用独立的显式授权准备多归属原件。之后保存画布不得自行加入项目。
    file_url = f"/files/{cards[0]['file_id']}"
    membership = file_url + '/projects/other'
    granted = await client.put(membership, params={'request_id': str(uuid4())})
    assert granted.status_code == 200 and granted.json()['data'], granted.text

    async def scene(project):
        result = await seed_scene_canvas(client, f'/canvases/{project}', json={'name': project})
        document = result.json()['data']['document']
        return canvas_url(f"/canvases/{project}/{document['id']}"), document

    source, original = await scene('p')
    original['cards'] = cards
    saved = await client.put(source, json={'request_id': 'source', 'expected_revision': 0, 'document': original})
    assert saved.status_code == 200, saved.text
    before = (await client.get(source)).json()['data']['document']
    target, doc = await scene('other')

    async def save(request_id, revision, selection):
        return await client.put(target, json={'request_id': request_id, 'expected_revision': revision,
                                              'document': {**doc, 'cards': selection}})

    denied = await save('foreign', 0, cards[1:])
    assert denied.status_code == 422 and denied.json()['detail']['code'] == 'INVALID_MEDIA_FILE'
    assert original['id'] not in denied.text
    adopted = await save('adopt', 0, cards[:1])
    assert adopted.status_code == 200, adopted.text
    reopened = (await client.get(target)).json()['data']['document']
    assert [card['file_id'] for card in reopened['cards']] == [cards[0]['file_id']]
    detail = (await client.get(file_url)).json()['data']
    assert {row['canvas_id'] for row in detail['canvas_locations']} == {original['id'], doc['id']}
    protected = await client.delete(membership, params={'request_id': str(uuid4())})
    assert protected.status_code == 409, protected.text
    released = await save('release', 1, [])
    assert released.status_code == 200, released.text
    removed = await client.delete(membership, params={'request_id': str(uuid4())})
    assert removed.status_code == 200, removed.text
    assert (await save('after-revocation', 2, cards[:1])).status_code == 422
    assert (await client.get(source)).json()['data']['document'] == before
    detail = (await client.get(file_url)).json()['data']
    assert [row['canvas_id'] for row in detail['canvas_locations']] == [original['id']]

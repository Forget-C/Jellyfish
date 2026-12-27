"""自由画布按项引用文件，不将本次引用转成独立项目归属。"""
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
        async with client.canvas_sessions.begin() as db:
            item = await db.get(FileItem, file_id)
            item.owner_user_id = 'another-author'
        assert (await client.get(file_url)).status_code == 404
        assert (await client.get(file_url + '/download')).status_code == 404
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

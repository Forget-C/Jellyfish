"""Public laboratory ownership checks using controlled members and the production router."""

import pytest

from app.api.identity import get_identity_provider
from app.core.identity import Principal, SingleUserIdentityProvider, TenantMembership, UserIdentity
from app.main import app
from tests.test_generation_canvas_api import canvas_client, canvas_file_store  # pylint: disable=unused-import


class Members(SingleUserIdentityProvider):
    tenant = 'a'
    user = 'Alice'
    admin = False

    async def current(self):
        return Principal(user=UserIdentity(user_id=self.user, display_name=self.user),
                         membership=TenantMembership(tenant_id=self.tenant, is_tenant_admin=self.admin))


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
@pytest.mark.parametrize('kind', ['chat', 'text', 'image', 'video'])
async def test_history_follows_membership_and_creator(canvas_client, kind):
    members = Members()
    app.dependency_overrides[get_identity_provider] = lambda: members
    base = '/api/v1/studio/experiment-sessions'
    listing = f'{base}?lab_type={kind}'
    client = canvas_client
    created = await client.post(base, json={'lab_type': kind, 'title': '私人试验'})
    assert created.status_code == 201, created.text
    session_id = created.json()['data']['id']
    item = f'{base}/{session_id}'
    chat = f'/api/v1/studio/chat/sessions/{kind}/{session_id}'
    wrong = 'chat' if kind != 'chat' else 'text'
    wrong_url = f'/api/v1/studio/chat/sessions/{wrong}/{session_id}'
    for path in ['/snapshot', '/events?follow=false']:
        assert (await client.get(wrong_url + path)).status_code == 404
    members.user = 'alice'
    for members.tenant, members.admin in [('a', False), ('A', True)]:
        assert (await client.get(listing)).json()['data'] == []
        for path in ['/snapshot', '/events?follow=false', '/requests/request-1']:
            assert (await client.get(chat + path)).status_code == 404
        if kind == 'chat':
            lab = f'/api/v1/studio/chat/sessions/lab/{session_id}'
            assert (await client.patch(lab + '/models', json={'text': None})).status_code == 404
            assert (await client.post(lab + '/turns/first/stop')).status_code == 404
        if kind == 'text':
            assert (await client.post(chat + '/turns/first/stop', json={})).status_code == 404
        assert (await client.post(chat + '/turns', json={})).status_code == 404
        assert (await client.patch(item, json={'title': '改名'})).status_code == 404
        assert (await client.delete(item + '/messages')).status_code == 404
        assert (await client.delete(item)).status_code == 404
    members.tenant = 'a'
    assert (await client.patch(item, json={'title': '本租户管理'})).status_code == 200
    members.admin = False
    assert (await client.get(chat + '/snapshot')).status_code == 404
    members.user = 'Alice'
    assert (await client.get(listing)).json()['data'][0]['title'] == '本租户管理'
    assert (await client.get(chat + '/snapshot')).status_code == 200

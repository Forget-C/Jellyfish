"""Create and re-read shared asset settings as a third-party MCP client."""
import pytest

from app import dependencies
from tests.test_canvas_mcp_generation_runs import create_mcp_app, invoke, mcp_connection
from tests.test_generation_canvas_runs import runtime  # noqa: F401


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['independent'], indirect=True)
async def test_mcp_creates_and_retrieves_settings_for_every_shared_asset_kind(runtime, monkeypatch):
    monkeypatch.setattr(dependencies, 'async_session_maker', runtime.sessions)
    app = create_mcp_app()
    async with app.router.lifespan_context(app), mcp_connection(app) as mcp:
        for kind, field, value in (
            ('actor', 'hair', 'Black curls'),
            ('scene', 'spatial_layout', 'A narrow entry with two doors'),
            ('prop', 'materials', 'Brass'),
            ('costume', 'patterns_accessories', 'Silver buttons'),
        ):
            command = {
                'kind': kind, 'id': f'manual-{kind}', 'name': f'Harbor {kind}',
                field: value, 'tags': ['harbor'], 'supplementary_info': 'Keep the original design',
            }
            asset = await invoke(mcp, 'shared_asset_create_from_settings', command=command)
            assert asset['id'] == command['id']
            assert asset['settings'][field] == value
            assert asset['settings']['supplementary_info'] == command['supplementary_info']
            assert asset['tags'] == ['harbor']
            assert await invoke(mcp, 'shared_asset_read', kind=kind, asset_id=asset['id']) == asset
            found = await invoke(mcp, 'shared_asset_list', kind=kind, q=command['name'])
            assert found['items'] == [asset]
            assert not (await invoke(mcp, 'shared_asset_list_images', kind=kind, asset_id=asset['id']))['items']


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['independent'], indirect=True)
async def test_mcp_rejects_private_or_conflicting_shared_asset_creation(runtime, monkeypatch):
    monkeypatch.setattr(dependencies, 'async_session_maker', runtime.sessions)
    app = create_mcp_app()
    async with app.router.lifespan_context(app), mcp_connection(app) as mcp:
        original = {'kind': 'prop', 'id': 'prop', 'name': 'Pocket watch', 'materials': 'Brass'}
        asset = await invoke(mcp, 'shared_asset_create_from_settings', command=original)
        for invalid in (
            {**original, 'id': 'new-id', 'materials': 'Copper'},
            {**original, 'name': 'Other name', 'materials': 'Copper'},
            {**original, 'id': 'private-prop', 'name': 'Private prop', 'project_id': runtime.project_id},
            {**original, 'id': 'new-role', 'name': 'Private character', 'kind': 'character'},
            {**original, 'id': 'wrong-setting', 'name': 'Wrong setting', 'hair': 'Blonde'},
            {**original, 'id': 'no-style', 'name': 'No style', 'style': None},
        ):
            assert (await mcp.call_tool('shared_asset_create_from_settings', {'command': invalid})).isError
        assert await invoke(mcp, 'shared_asset_read', kind='prop', asset_id='prop') == asset
        found = await invoke(mcp, 'shared_asset_list', kind='prop')
        assert found['items'] == [asset]
        assert not any(tool.name.startswith(('shared_asset_update', 'shared_asset_delete'))
                       for tool in (await mcp.list_tools()).tools)

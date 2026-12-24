"""Serve the shared canvas tools over MCP Streamable HTTP."""
import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from hmac import compare_digest

from mcp.server.fastmcp import FastMCP
from mcp.server.fastmcp.exceptions import ToolError
from mcp.server.transport_security import TransportSecuritySettings
from starlette.datastructures import Headers
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

from app.canvas_mcp import (
    assets, files, generation_inputs, generation_runs, grouped_edits, layout, lifecycle, tools, uploads,
)


MCP_PATH = '/mcp'


class CanvasServer(FastMCP):
    """MCP 的工具参数不能提供调用主体或受理来源。"""

    async def call_tool(self, name, arguments):
        if {'user_id', 'tenant_id', 'principal', 'operation_source', 'initiator_user_id'} & arguments.keys():
            raise ToolError('身份和来源由部署绑定')
        return await super().call_tool(name, arguments)


def create_server(upload_endpoint: uploads.CanvasUploadEndpoint) -> FastMCP:
    """A fresh SDK server is needed on each application startup."""
    server = CanvasServer(
        'Jellyfish Canvas',
        stateless_http=True,
        json_response=True,
        streamable_http_path=MCP_PATH,
        # The outer endpoint validates Origins against Jellyfish deployment settings.
        transport_security=TransportSecuritySettings(enable_dns_rebinding_protection=False),
    )
    tools.register(server)
    lifecycle.register(server)
    layout.register(server)
    grouped_edits.register(server)
    generation_inputs.register(server)
    generation_runs.register(server)
    files.register(server)
    assets.register(server)
    uploads.register(server, upload_endpoint)
    return server


@asynccontextmanager
async def run_transport(upload_endpoint: uploads.CanvasUploadEndpoint) -> AsyncIterator[ASGIApp]:
    """The task that enters the SDK's cancel scope must also exit it."""
    server = create_server(upload_endpoint)
    transport = server.streamable_http_app()
    started = asyncio.Event()
    stop = asyncio.Event()

    async def run():
        async with server.session_manager.run():
            started.set()
            await stop.wait()

    manager = asyncio.create_task(run())
    ready = asyncio.create_task(started.wait())
    try:
        await asyncio.wait((manager, ready), return_when=asyncio.FIRST_COMPLETED)
        if manager.done():
            await manager
        yield transport
    finally:
        ready.cancel()
        stop.set()
        await asyncio.gather(ready, return_exceptions=True)
        await manager


class CanvasMcpEndpoint:
    """Validate the browser origin and bearer credential for every MCP HTTP request."""

    def __init__(self, secret_key: str, allowed_origins: list[str], endpoint: ASGIApp | None = None):
        self._secret_key = secret_key.encode()
        self._allowed_origins = set(allowed_origins) - {'*'}
        self._endpoint = endpoint

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        headers = Headers(scope=scope)
        origin = headers.get('origin')
        if origin is not None and origin not in self._allowed_origins:
            await JSONResponse({'error': 'Invalid Origin'}, status_code=403)(scope, receive, send)
            return
        scheme, _, credential = headers.get('authorization', '').partition(' ')
        if scheme.lower() != 'bearer' or not compare_digest(credential.encode('latin-1'), self._secret_key):
            await JSONResponse(
                {'error': 'A valid canvas MCP credential is required'},
                status_code=401,
                headers={'WWW-Authenticate': 'Bearer', 'Cache-Control': 'no-store'},
            )(scope, receive, send)
            return
        scope.setdefault('state', {})['mcp_export_scope'] = scope['app'].state.mcp_export_scope
        endpoint = self._endpoint or scope['app'].state.canvas_mcp_transport
        await endpoint(scope, receive, send)

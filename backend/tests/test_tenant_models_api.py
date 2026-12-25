"""通过公开模型接口与仅监听本地的提供方，核对配置隔离和实际调用次数。"""

import asyncio
from contextlib import asynccontextmanager
from http.server import BaseHTTPRequestHandler, HTTPServer
from threading import Thread
from uuid import uuid4

from httpx import ASGITransport, AsyncClient
import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.identity import current_principal
from app.core.identity import Principal, TenantMembership, UserIdentity
from app.dependencies import get_db
from tests.support.llm_api_app import build_llm_only_app
from tests.test_tenant_access import engine, shared


@pytest.fixture
def receiver():
    calls = []

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            self.rfile.read(int(self.headers["content-length"]))
            calls.append(self.headers["authorization"])
            self.send_response(200)
            self.end_headers()
            self.wfile.write(b'{"choices":[{"message":{"content":"ok"}}]}')

    with HTTPServer(("127.0.0.1", 0), Handler) as server:
        thread = Thread(target=server.serve_forever)
        thread.start()
        try:
            yield f"http://127.0.0.1:{server.server_port}/v1", calls
        finally:
            server.shutdown()
            thread.join()


@asynccontextmanager
async def workspace(engine, receiver):
    app = build_llm_only_app()

    async def connection():
        async with AsyncSession(engine, expire_on_commit=False) as db:
            yield db
            await db.commit()

    def switch(tenant="Tenant", admin=True):
        app.dependency_overrides[current_principal] = lambda: Principal(
            user=UserIdentity(user_id="sam", display_name="Sam"),
            membership=TenantMembership(tenant_id=tenant, is_tenant_admin=admin),
        )

    switch()
    app.dependency_overrides[get_db] = connection
    async with shared(engine), AsyncClient(transport=ASGITransport(app=app),
                                          base_url="http://test/api/v1/llm/") as http:
        url, calls = receiver
        provider = dict(id=uuid4().hex, name=uuid4().hex, provider_key="openai",
                        base_url=url, api_key="secret-a", status="active")
        assert (await http.post("providers", json=provider)).status_code == 201
        yield http, switch, provider, calls


async def test_concurrent_first_reads_share_one_tenant_settings_row(engine, receiver):
    async with workspace(engine, receiver) as (http, switch, _, calls):
        switch(uuid4().hex)
        # 先建立两条独立连接，避免建连时间把首次查询串行化。
        async with engine.connect(), engine.connect():
            pass
        responses = await asyncio.gather(*(http.get("model-settings") for _ in range(6)))
        assert [r.status_code for r in responses] == [200] * 6
        assert len({r.json()["data"]["id"] for r in responses}) == 1
        assert not calls


async def test_admin_only_calls_and_credentials(engine, receiver):
    async with workspace(engine, receiver) as (http, switch, provider, calls):
        path = "providers/" + provider["id"]
        call = dict(model="local", category="text")
        switch(admin=False)
        assert (await http.get(path + "/credentials")).status_code == 403
        assert (await http.get("providers")).status_code == 403
        assert (await http.post(path + "/models/import", json={"models": [{"name": "local", "category": "text"}]})).status_code == 403
        assert (await http.post(path + "/test-call", json=call)).status_code == 403
        assert (await http.patch(path, json={"status": "disabled"})).status_code == 403
        assert (await http.put("model-settings", json={"api_timeout": 80})).status_code == 403
        assert (await http.delete(path)).status_code == 403
        assert not calls
        switch("tenant")
        assert (await http.get(path + "/credentials")).status_code == 404
        assert (await http.post(path + "/test-call", json=call)).status_code == 404
        assert not calls
        switch()
        assert (await http.post(path + "/test-call", json=call)).json()["data"]["outcome"] == "success"
        assert calls == ["Bearer secret-a"]


async def test_provider_name_and_binding_are_tenant_local(engine, receiver):
    async with workspace(engine, receiver) as (http, switch, provider, calls):
        other = dict(provider, id=uuid4().hex, api_key="secret-b")
        assert (await http.post("providers", json=other)).status_code == 409
        switch("tenant")
        assert (await http.post("providers", json=other)).status_code == 201
        assert (await http.post(f"providers/{other['id']}/test-call",
                                json=dict(model="local", category="text"))).status_code == 200
        assert calls == ["Bearer secret-b"]
        switch()
        model = dict(id=uuid4().hex, name="local", category="text", provider_id=provider["id"])
        assert (await http.post("models", json=model)).status_code == 201
        path = "models/" + model["id"]
        assert (await http.patch(path, json={"provider_id": other["id"]})).status_code == 400
        assert (await http.get(path)).json()["data"]["provider_id"] == provider["id"]
        switch("tenant")
        assert (await http.get(path)).status_code == 404
        assert (await http.put("model-settings", json={"default_text_model_id": model["id"]})).status_code == 422


async def test_member_can_select_models_without_configuration(engine, receiver):
    async with workspace(engine, receiver) as (http, switch, provider, calls):
        model = dict(id=uuid4().hex, name=uuid4().hex, category="text", provider_id=provider["id"],
                     params={"note": "secret-param"}, description="secret-note", created_by="secret-owner")
        assert (await http.post("models", json=model)).status_code == 201
        assert (await http.put("model-settings", json={"default_text_model_id": model["id"]})).status_code == 200
        path = "models/" + model["id"]
        switch(admin=False)
        assert (await http.get("model-settings")).json()["data"]["default_text_model_id"] == model["id"]
        for result in [await http.get(path), await http.get("models", params={"q": model["name"]})]:
            assert result.status_code == 200
            assert model["name"] in result.text and "effective_capabilities" in result.text
            assert "secret-" not in result.text
        verify = path + "/capability-verifications"
        assert (await http.get(verify)).status_code == 403
        assert (await http.post(verify, json={"capability": "tool_calling"})).status_code == 403
        assert (await http.get(verify + "?current_tool_only=true")).json()["data"] == []
        assert (await http.delete(path)).status_code == 403
        assert not calls
        switch()
        assert (await http.post(verify, json={"capability": "tool_calling"})).status_code == 200
        assert calls == ["Bearer secret-a"]
        switch(admin=False)
        outcome = (await http.get(verify + "?current_tool_only=true")).json()["data"][0]
        assert outcome["outcome"] == "failed" and not outcome["provider_name"] and not outcome["endpoint"]
        switch("tenant")
        assert (await http.get(verify)).status_code == 404
        switch()
        assert (await http.patch("providers/" + provider["id"], json={"status": "disabled"})).status_code == 200
        switch(admin=False)
        assert (await http.get(path)).status_code == 404
        assert (await http.get("models", params={"q": model["name"]})).json()["data"]["items"] == []
        assert (await http.get("model-settings")).json()["data"]["default_text_model_id"] is None

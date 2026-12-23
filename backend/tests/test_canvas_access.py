"""可信成员通过公开画布和章节接口验证归属与只读回执。"""
from uuid import uuid4

import pytest

from tests.test_chapter_access import api, members

pytestmark = pytest.mark.asyncio
ROOT = "generation-canvases"


async def test_free_canvas_owner_and_current_tenant_admin(api, members):
    created = (await api.post(ROOT, json={"name": "相同名称"})).json()["data"]
    url = ROOT + "/" + created["id"]
    members.user = "another"
    assert (await api.get(url)).status_code == 404
    assert (await api.get(url + "/runtime")).status_code == 404
    own = (await api.post(ROOT, json={"name": "相同名称"})).json()["data"]
    page = (await api.get(ROOT, params={"q": "相同", "page_size": 1})).json()["data"]
    assert page["pagination"]["total"] == 1
    assert page["items"][0]["id"] == own["id"]
    assert (await api.delete(url, params={"expected_revision": 0})).status_code == 404
    members.user = "owner"
    assert (await api.get(url)).status_code == 200
    members.tenant = "another"
    assert (await api.get(url)).status_code == 404
    assert (await api.get(ROOT)).json()["data"]["pagination"]["total"] == 0


async def test_chapter_canvas_counts_and_project_access(api, members):
    chapter = str(uuid4())
    body = dict(project_id="project", id=chapter, title="雾", index=1, raw_text="天亮")
    assert (await api.post("chapters", json=body)).status_code == 201
    path = "chapters/" + chapter + "/canvases"
    params = dict(project_id="project", request_id=str(uuid4()))
    response = await api.post(path, params=params)
    assert response.status_code in (200, 201), response.text
    canvas = response.json()["data"]
    url = ROOT + "/" + canvas["id"]
    assert (await api.get(url, params=params)).status_code == 200
    assert (await api.get(url)).status_code == 404
    assert (await api.get(url, params={"project_id": "wrong"})).status_code == 404
    assert (await api.get("chapters", params=params)).json()["data"]["items"][0]["canvas_count"] == 1
    members.operate.clear()
    assert (await api.get(url, params=params)).status_code == 200
    assert (await api.post(path, params={**params, "request_id": str(uuid4())})).status_code == 403
    command = dict(document=canvas["document"], expected_revision=0, request_id="edit")
    assert (await api.put(url, params=params, json=command)).status_code == 403
    assert (await api.get(path, params=params)).json()["data"]["pagination"]["total"] == 1
    members.read.clear()
    assert (await api.get(url, params=params)).status_code == 403
    assert (await api.get(url + "/runtime", params=params)).status_code == 403
    assert (await api.get(path, params=params)).status_code == 403


async def test_read_only_receipt_checks_request_owner_and_document(api, members):
    chapter = str(uuid4())
    body = dict(project_id="project", id=chapter, title="雾", index=1, raw_text="天亮")
    assert (await api.post("chapters", json=body)).status_code == 201
    path = "chapters/" + chapter + "/canvases"
    params = dict(project_id="project", request_id=str(uuid4()))
    canvas = (await api.post(path, params=params)).json()["data"]
    url = ROOT + "/" + canvas["id"]
    receipt = url + "/save-receipt"
    command = dict(document=canvas["document"], expected_revision=0, request_id="edit")
    saved = await api.put(url, params=params, json=command)
    assert saved.status_code == 200, saved.text
    members.user = "owner"
    assert (await api.put(url, params=params, json=command)).status_code == 409
    assert (await api.post(receipt, params=params, json=command)).status_code == 409
    assert (await api.post(path, params=params)).status_code == 409
    members.user = "writer"
    members.operate.clear()
    assert (await api.post(receipt, params=params, json=command)).json() == saved.json()
    changed = {**command, "document": {**command["document"], "name": "修改"}}
    assert (await api.post(receipt, params=params, json=changed)).status_code == 409
    missing = {**changed, "request_id": "missing", "expected_revision": 1}
    assert (await api.post(receipt, params=params, json=missing)).json()["data"] is None
    assert (await api.get(url, params=params)).json()["data"]["revision"] == 1
    members.read.clear()
    assert (await api.post(receipt, params=params, json=command)).status_code == 403


async def test_draft_first_save_and_copy_validate_destination(api, members):
    canvas_id = str(uuid4())
    path = ROOT + "/drafts/" + canvas_id
    draft = (await api.get(path)).json()["data"]["document"]
    card = {"type": "content.text", "id": "source", "text": "仅本人可读"}
    first = dict(document={**draft, "cards": [card]}, expected_revision=0, request_id="draft")
    saved = await api.put(path, json=first)
    assert saved.status_code == 200, saved.text
    url = ROOT + "/" + canvas_id
    assert (await api.post(url + "/save-receipt", json=first)).json() == saved.json()
    copied = {**first["document"], "cards": [card, {**card, "id": "copy"}]}
    command = dict(document=copied, expected_revision=1, request_id="copy")
    assert (await api.put(url, params={"project_id": "project"}, json=command)).status_code == 404
    members.user = "Writer"
    assert (await api.put(url, json=command)).status_code == 404
    assert (await api.get(path)).status_code == 404
    members.user = "writer"
    assert len((await api.get(url)).json()["data"]["document"]["cards"]) == 1
    assert (await api.put(url, json=command)).status_code == 200
    assert len((await api.get(url)).json()["data"]["document"]["cards"]) == 2

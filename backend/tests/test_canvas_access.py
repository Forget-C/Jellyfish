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
    chat = "chat/sessions/canvas/" + canvas["id"]
    turn = {"request_id": "read-only", "text": "给我建议"}
    assert (await api.post(chat + "/turns", params=params, json=turn)).status_code == 403
    snapshot = (await api.get(chat + "/snapshot", params=params)).json()["data"]
    assert snapshot["history"]["turns"] == []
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


async def test_free_canvas_reference_keeps_structure_but_does_not_grant_access(api, members):
    from tests.test_project_cover_api import PNG

    uploaded = await api.post("files/upload", data={"project_id": "project", "usage_kind": "upload", "source_ref": "origin"},
                              files={"file": ("poster.png", PNG, "image/png")})
    key = uploaded.json()["data"]["id"]
    canvas = (await api.post(ROOT, json={"name": "引用"})).json()["data"]
    url = ROOT + "/" + canvas["id"]
    doc = canvas["document"]
    doc.update(cover_file_id=key, cards=[{"id": "source", "type": "content.image", "file_id": key}])
    source = {"card_id": "source", "file_id": key}
    slots = [{"position_id": name, "purpose": "key_frame", "external_sources": [source],
              "selection": {**source, "modality": "image"}} for name in ("a", "b")]
    doc["cards"].append({"id": "shot", "type": "direction.shot", "production_positions": slots})
    saved = await api.put(url, json=dict(document=doc, expected_revision=0, request_id="select"))
    assert saved.status_code == 200, saved.text
    members.operate.clear()
    assert (await api.get(f"files/{key}/download")).status_code == 200
    members.read.clear()
    assert (await api.get(f"files/{key}/download")).status_code == 404
    assert (await api.get(url)).json()["data"]["document"]["cards"][0]["file_id"] == key
    assert (await api.get(ROOT)).json()["data"]["items"][0].get("cover_file_id") is None
    assert (await api.get("home/recent-canvases")).json()["data"][0]["cover_file_id"] is None
    doc["cards"].append({"id": "other", "type": "direction.shot", "name": "另一镜"})
    edited = await api.put(url, json=dict(document=doc, expected_revision=1, request_id="edit"))
    assert edited.status_code == 200, edited.text
    removed = slots[0].pop("selection")
    assert (await api.put(url, json=dict(document=doc, expected_revision=2, request_id="release"))).status_code == 200
    slots[0]["selection"] = removed
    assert (await api.put(url, json=dict(document=doc, expected_revision=3, request_id="reuse"))).status_code == 422
    slots[0].pop("selection")
    slots.append({**slots[0], "position_id": "c"})
    assert (await api.put(url, json=dict(document=doc, expected_revision=3, request_id="extend"))).status_code == 422
    assert (await api.get(f"files/{key}/download")).status_code == 404
    reopened = (await api.get(url)).json()["data"]["document"]["cards"][1]["production_positions"]
    assert not reopened[0].get("selection") and reopened[1]["selection"]["file_id"] == key
    members.read.add("project")
    assert (await api.get(ROOT)).json()["data"]["items"][0]["cover_file_id"] == key
    assert (await api.get("home/recent-canvases")).json()["data"][0]["cover_file_id"] == key


async def test_member_can_prepare_and_reopen_frame_only_in_own_storage(api, members, tmp_path):
    import subprocess

    members.tenant = "frames"
    clip = tmp_path / "clip.mp4"
    subprocess.run(["ffmpeg", "-loglevel", "error", "-f", "lavfi", "-i", "color=red:s=32x24:r=10:d=0.2",
                    "-c:v", "libx264", str(clip)], check=True)
    uploaded = await api.post("files/upload", files={"file": ("clip.mp4", clip.read_bytes(), "video/mp4")})
    key = uploaded.json()["data"]["id"]
    canvas = (await api.post(ROOT, json={"name": "自制"})).json()["data"]
    url = ROOT + "/" + canvas["id"]
    doc = canvas["document"]
    doc.update(cards=[{"id": "source", "type": "content.video", "file_id": key}])
    saved = await api.put(url, json=dict(document=doc, expected_revision=0, request_id="select"))
    assert saved.status_code == 200, saved.text
    request = dict(request_id="extract", source_card_id="source", source_file_id=key, at_ms=0)
    frame = await api.post(url + "/video-frames", json=request)
    assert frame.status_code == 200, frame.text
    path = f'files/{frame.json()["data"]["file_id"]}/download'
    assert (await api.get(path)).content.startswith(b"\x89PNG")
    members.user = "other"
    assert (await api.get(path)).status_code == 404


async def test_run_receipt_lookup_never_executes_a_missing_command(api, members):
    canvas = (await api.post(ROOT, json={"name": "核实旧执行"})).json()["data"]
    path = ROOT + "/" + canvas["id"]
    command = {"request_id": "original", "preview_token": "expired"}
    response = await api.post(path + "/run-receipt", json=command)
    assert response.status_code == 200
    assert response.json()["data"] is None
    assert not (await api.get(path + "/runtime")).json()["data"]["runs"]
    assert (await api.post(path + "/run-receipt", json={**command, "preview_token": ""})).status_code == 422
    members.user = "other"
    assert (await api.post(path + "/run-receipt", json=command)).status_code == 404


async def test_confirmation_receipt_cannot_create_an_approval(api, members):
    canvas = (await api.post(ROOT, json={"name": "本机选择"})).json()["data"]
    path = "chat/sessions/canvas/" + canvas["id"] + "/confirmation-receipts/missing"
    body = {"action": "approve", "decision_id": "bare", "expected_revision": 0}
    response = await api.post(path, json=body)
    assert response.status_code == 200
    assert response.json()["data"] is None
    assert (await api.get(ROOT + "/" + canvas["id"])).json()["data"]["revision"] == 0
    members.user = "other"
    assert (await api.post(path, json=body)).status_code == 404

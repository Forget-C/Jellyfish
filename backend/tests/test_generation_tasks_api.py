"""固定媒体生成任务路由的 Binder 覆盖。"""

from __future__ import annotations

from fastapi.testclient import TestClient

from app.api.v1.routes.studio import generation_tasks as route
from app.api.tenant import get_tenant_db
from app.main import app
from app.schemas.task import TaskCreatedRead


def test_asset_image_task_routes_bind_asset_slots_from_path(client: TestClient, monkeypatch) -> None:
    """演员、角色与具名资产路径必须固定为同一种资产图片槽位命令。"""
    db = object()
    calls = []

    async def override_db():
        yield db

    async def submit(session, command, request_id):
        assert session is db
        calls.append((command, request_id))
        return TaskCreatedRead(task_id="task-1", status="queued")

    monkeypatch.setattr(route, "submit_asset_image_task", submit)
    monkeypatch.setitem(app.dependency_overrides, get_tenant_db, override_db)
    cases = (
        ("/actors/actor-1/slots/11/tasks", "actor-1", "11", "actor"),
        ("/characters/character-1/slots/12/tasks", "character-1", "12", "character"),
        ("/assets/prop/prop-1/slots/13/tasks", "prop-1", "13", "prop"),
    )
    for index, (path, entity_id, slot_id, asset_type) in enumerate(cases, start=1):
        response = client.post(
            "/api/v1/studio/generation-tasks" + path,
            headers={"Idempotency-Key": f"request-{index}"},
            json={
                "execution_prompt": "最终资产提示词",
                "operation_input": {"kind": "image_generation", "target_ratio": "1:1"},
            },
        )
        assert response.status_code == 201, response.text
        assert response.json()["data"] == {"task_id": "task-1", "status": "queued", "reused": False}
        assert len(calls) == index
        command, request_id = calls[-1]
        assert request_id == f"request-{index}"
        assert command.modality.value == "image"
        assert command.operation.value == "image_generation"
        assert command.delivery.value == "async_polling"
        assert command.target.kind.value == "asset_image_slot"
        assert command.target.entity_id == entity_id
        assert command.target.slot_id == slot_id
        assert command.target.asset_type == asset_type

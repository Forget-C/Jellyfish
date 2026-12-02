"""Use the full production API and reject the retired execution paths for new operations."""

from contextlib import asynccontextmanager

import httpx
import pytest
from fastapi import FastAPI

from app import task_worker
from app.api.v1 import router
from app.dependencies import get_db

_MIGRATED_KINDS = {
    'script_consistency', 'script_optimize', 'script_simplify', 'script_character_portrait',
    'script_scene_info', 'script_prop_info', 'script_costume_info', 'directing_divide',
    'directing_shooting_check', 'directing_object_extract', 'directing_storyboard_check',
}


@asynccontextmanager
async def cutover_client(sessions, monkeypatch, *, include_app=False):
    """Accept new requests with every old route absent and guard all eleven Worker branches."""
    async def database():
        async with sessions.begin() as db:
            yield db

    legacy = task_worker.generate_script_result

    def guard_dispatch(kind, *args):
        if kind in _MIGRATED_KINDS:
            pytest.fail(f'新任务调用了旧分派：{kind}')
        return legacy(kind, *args)

    def guard_saved_storyboard(*_args):
        pytest.fail('新任务调用了旧分派：directing_storyboard_check')

    monkeypatch.setattr(task_worker, 'generate_script_result', guard_dispatch)
    monkeypatch.setattr(task_worker.TaskWorker, '_saved_storyboard_check', guard_saved_storyboard)
    app = FastAPI()
    app.include_router(router, prefix='/api/v1')
    app.dependency_overrides[get_db] = database
    from app.main import http_exception_handler
    from app.services.generation_canvas.errors import CanvasDomainError

    app.add_exception_handler(CanvasDomainError, http_exception_handler)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url='http://test') as client:
        yield (client, app) if include_app else client

"""剧本纯计算与新 Worker 的结果保存、缺失输入失败边界。"""

import pytest
from hashlib import sha256
from sqlalchemy.ext.asyncio import create_async_engine

from app.core.db import Base
from app.core.identity import SingleUserIdentityProvider
from app.core.permissions import SingleUserPermissionPolicy
from app.core.tenant_access import TenantAccess
from app.models.llm import Model, Provider
from app.models.task import Task
from app.schemas.skills.script_processing import ScriptConsistencyCheckResult
from app.services.chapters import script_operations
from app.services.task_service import TaskService
from app.task_worker import TaskWorker


@pytest.mark.asyncio
@pytest.mark.parametrize("missing", [False, True])
@pytest.mark.parametrize("kind,args,agent_name,expected", [
    ("script_consistency", {"script_text": "第一幕"}, "ConsistencyCheckerAgent",
     {"issues": [], "checked_lines": [1], "has_issues": False, "summary": "已核对"}),
])
async def test_script_worker_preserves_inputs_and_result_or_fails_missing_data(monkeypatch, kind, args, agent_name, expected, missing):
    """实际 Worker 调用纯生成器：保留冻结输入和结果形状，缺失输入不调用 Agent。"""
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    sessions = TenantAccess(await SingleUserIdentityProvider().current(), engine, policy=SingleUserPermissionPolicy()).sessions()
    calls = []
    result_type = ScriptConsistencyCheckResult

    class Agent:
        """仅模拟模型计算，任务状态和事务仍由真实 Worker 维护。"""

        def __init__(self, llm):
            """接收执行器构建的模型。"""
            pass

        def extract(self, **kwargs):
            """捕获传给模型的冻结参数并返回结构化结果。"""
            calls.append(kwargs)
            return result_type.model_validate(expected)

    monkeypatch.setattr(script_operations, agent_name, Agent)
    monkeypatch.setattr("app.task_worker.build_langchain_chat", lambda **kwargs: object())
    worker = TaskWorker(sessions)
    try:
        async with sessions() as db:
            db.add(Provider(id="provider", provider_key='openai', name="OpenAI", api_key="test", base_url="https://provider.invalid"))
            await db.flush()
            db.add(Model(id="model", provider_id="provider", category="text", name="text-model"))
            await db.flush()
            task = await TaskService(db).submit(
                kind=kind, provider_id="provider", target_type="text_consistency_check", target_id="draft", snapshot={
                    "agent_output_version": 1,
                    "agent_input": {} if missing else args,
                    "model_execution_basis": {
                        "model_id": "model", "model_name": "text-model", "provider_id": "provider",
                        "provider_key": "openai", "base_url": "https://provider.invalid", "model_params": {},
                    },
                })
            await TaskService(db).claim(task.id, worker_id=worker.worker_id)
            await db.commit()
        await worker._execute(task.id)
        async with sessions() as db:
            saved = await db.get(Task, task.id)
            if missing:
                assert saved.status == "failed" and saved.result is None
                assert not calls
            else:
                assert saved.status == "succeeded"
                assert saved.result == {**expected, "check_scope": "source_consistency", "policy_version": 2, "review_version": sha256(b"[]").hexdigest(),
                    "source_version": sha256(args["script_text"].encode()).hexdigest(),
                    "explanation_version": sha256(b"[]").hexdigest()}
                assert len(calls) == 1
                assert calls[0] == {**args, "explanations": '{"adopted": [], "review_only": []}'}
    finally:
        worker.text_pool.shutdown(wait=True)
        await engine.dispose()

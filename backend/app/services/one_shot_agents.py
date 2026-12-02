"""注册一次性 Agent，供任务执行和业务工具共同调用。"""

from collections.abc import Callable
from dataclasses import dataclass
from typing import Generic, TypeVar

from fastapi import HTTPException
from langchain_core.language_models.chat_models import BaseChatModel
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.chains.agents.script_simplifier_agent import ScriptSimplifierAgent
from app.core.contracts.task import TaskStatus
from app.models.llm import Model, ModelCategoryKey, ModelSettings, Provider
from app.models.task import Task
from app.schemas.skills.script_processing import ScriptSimplificationResult
from app.schemas.task import TaskCreatedRead
from app.services.llm.provider_resolver import resolve_provider_config_from_provider
from app.services.llm.task_execution import freeze_model_execution
from app.services.task_service import TaskService


Input = TypeVar("Input", bound=BaseModel)
Output = TypeVar("Output", bound=BaseModel)


@dataclass(frozen=True, slots=True)
class OneShotAgent(Generic[Input, Output]):
    """声明可独立调用的类型化操作。"""

    key: str
    version: int
    input_type: type[Input]
    output_type: type[Output]
    execute: Callable[[BaseChatModel, Input], Output]

    def invoke(self, llm: BaseChatModel, data: dict) -> Output:
        """任务与直接调用经过同一条输入、执行和输出校验链。"""
        result = self.execute(llm, self.input_type.model_validate(data))
        return self.output_type.model_validate(result)


class SimplificationInput(BaseModel):
    """精简使用提交时的章节原文，包括尚未保存的编辑。"""

    model_config = ConfigDict(extra="forbid")
    script_text: str = Field(description="完整章节原文", min_length=1)

    @field_validator("script_text")
    @classmethod
    def validate_source(cls, value: str) -> str:
        """保留原文空白，同时拒绝纯空白输入。"""
        if not value.strip():
            raise ValueError("请先输入原文")
        return value


class ChapterSimplificationRequest(SimplificationInput):
    """从章节编辑器提交或重放一次精简请求。"""

    request_id: str = Field(description="业务操作的请求标识", min_length=1, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")


def _simplify(llm: BaseChatModel, inputs: SimplificationInput) -> ScriptSimplificationResult:
    return ScriptSimplifierAgent(llm).extract(script_text=inputs.script_text)


SCRIPT_SIMPLIFICATION = OneShotAgent("script_simplify", 1, SimplificationInput, ScriptSimplificationResult, _simplify)
ONE_SHOT_AGENTS = {(SCRIPT_SIMPLIFICATION.key, SCRIPT_SIMPLIFICATION.version): SCRIPT_SIMPLIFICATION}


async def submit_one_shot_task(
    db: AsyncSession, *, operation: OneShotAgent, request_id: str, inputs: BaseModel,
    target_type: str, target_id: str, project_id: str | None, metadata: dict,
    reject_active: bool,
) -> TaskCreatedRead:
    """在调用方锁定业务目标后处理请求重放与受理。"""
    payload = operation.input_type.model_validate(inputs.model_dump()).model_dump(mode="json")
    targets = select(Task).where(Task.target_type == target_type, Task.target_id == target_id, Task.kind == operation.key)
    existing = await db.scalar(targets.where(Task.input_snapshot["agent_request_id"].as_string() == request_id))
    if existing is not None:
        if existing.input_snapshot["agent_input"] != payload:
            raise HTTPException(409, detail="task_request_conflict")
        return TaskCreatedRead(task_id=existing.id, status=TaskStatus(existing.status), reused=True)
    if reject_active:
        active = await db.scalar(targets.where(Task.status.in_((TaskStatus.queued, TaskStatus.running))).limit(1))
        if active is not None:
            raise HTTPException(409, detail="task_target_busy")

    settings = await db.get(ModelSettings, 1)
    model = await db.get(Model, settings.default_text_model_id) if settings and settings.default_text_model_id else None
    if model is None or model.category != ModelCategoryKey.text:
        raise HTTPException(400, detail="model_unavailable")
    provider = await db.get(Provider, model.provider_id)
    if provider is None:
        raise HTTPException(400, detail="model_unavailable")
    config = resolve_provider_config_from_provider(provider=provider, category=ModelCategoryKey.text)
    basis = freeze_model_execution(model, provider, config)
    snapshot = {
        "agent_request_id": request_id, "agent_input": payload, "agent_output_version": operation.version,
        "task_public_metadata": metadata, "model_execution_basis": basis.model_dump(mode="json"),
    }
    task = await TaskService(db).submit(
        kind=operation.key, title=operation.key, target_type=target_type, target_id=target_id,
        project_id=project_id, provider_id=provider.id, snapshot=snapshot,
    )
    return TaskCreatedRead(task_id=task.id, status=TaskStatus(task.status))

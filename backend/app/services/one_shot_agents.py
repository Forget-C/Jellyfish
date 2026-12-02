"""注册一次性 Agent，供任务执行和业务工具共同调用。"""

from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Generic, Literal, TypeVar

from fastapi import HTTPException
from langchain_core.language_models.chat_models import BaseChatModel
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.chains.agents import (
    CharacterPortraitAnalysisAgent, CostumeInfoAnalysisAgent, PropInfoAnalysisAgent, SceneInfoAnalysisAgent,
)
from app.chains.agents.script_simplifier_agent import ScriptSimplifierAgent
from app.core.contracts.asset_analysis import (
    CharacterPortraitAnalysisResult, CostumeInfoAnalysisResult, PropInfoAnalysisResult, SceneInfoAnalysisResult,
)
from app.core.contracts.directing.scene_objects import SceneObjectExtraction, SceneObjectExtractionInput
from app.core.contracts.directing.scene_storyboard import SavedStoryboardCheckInput, StoryboardReviewReport
from app.core.contracts.directing.shooting_preparation import ShootingCheckInput, ShootingCheckReport
from app.core.contracts.directing.workspace import DivisionResult, DivisionTaskInput
from app.core.contracts.model_capabilities import ModelCapabilityProfile
from app.core.contracts.task import TaskStatus, validate_public_text_field
from app.core.integrations.model_capabilities import describe_operation
from app.core.contracts.task_presentation import TaskResultPresentation
from app.models.llm import Model, ModelCategoryKey, ModelSettings, Provider
from app.models.task import Task
from app.schemas.skills.script_processing import (
    ScriptConsistencyCheckResult, ScriptConsistencyIssue, ScriptOptimizationResult, ScriptSimplificationResult,
)
from app.schemas.source_explanations import SourceExplanation
from app.schemas.task import TaskCreatedRead
from app.services.chapters.script_operations import check_consistency, optimize_source, validate_repair_input
from app.services.llm.provider_resolver import resolve_provider_config_from_provider
from app.services.llm.task_execution import freeze_model_execution
from app.services.task_service import TaskService


Input = TypeVar("Input", bound=BaseModel)
Output = TypeVar("Output", bound=BaseModel)
PublishText = Callable[[str], Awaitable[bool]]


@dataclass(frozen=True, slots=True)
class OneShotAgent(Generic[Input, Output]):
    """声明可独立调用的类型化操作。"""

    key: str
    version: int
    input_type: type[Input]
    output_type: type[Output]
    execute: Callable[[BaseChatModel, Input], Output]
    public_text_field: str | None = None
    presentation: TaskResultPresentation | None = None
    execute_streaming: Callable[[BaseChatModel, Input, PublishText], Awaitable[Output | None]] | None = None

    def __post_init__(self) -> None:
        """Require a declared output field and an explicit streaming executor together."""
        validate_public_text_field(self.output_type, self.public_text_field)
        if (self.public_text_field is None) != (self.execute_streaming is None):
            raise ValueError("public text requires an explicit streaming executor")

    def invoke(self, llm: BaseChatModel, data: dict) -> Output:
        """任务与直接调用经过同一条输入、执行和输出校验链。"""
        result = self.execute(llm, self.input_type.model_validate(data))
        return self.output_type.model_validate(result)


    async def invoke_streaming(self, llm: BaseChatModel, data: dict, publish: PublishText) -> Output | None:
        """Run the declared public stream and apply the same final output validation."""
        if self.execute_streaming is None:
            raise ValueError("operation has no streaming executor")
        output = await self.execute_streaming(llm, self.input_type.model_validate(data), publish)
        return self.output_type.model_validate(output) if output is not None else None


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


class ChapterConsistencyInput(SimplificationInput):
    """检查章节原文时使用的补充解释。"""

    source_explanations: list[SourceExplanation] = Field(default_factory=list, description="本次检查的补充解释")


class ChapterConsistencyRequest(ChapterConsistencyInput):
    """原文一致性检查的提交回执标识和输入。"""

    request_id: str = Field(description="业务操作的请求标识", min_length=1, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")


class SelectedRepairIssue(ScriptConsistencyIssue):
    """用户确认需要修复的原文问题。"""

    resolution: Literal["repair"] = Field(description="允许修复所选摘录")
    instruction: str = Field(default="", description="用户对问题的处理意见")


class ChapterRepairBasis(ScriptConsistencyCheckResult):
    """检查依据和用户选中的问题。"""

    issues: list[SelectedRepairIssue] = Field(description="明确选择的修复问题")


class ChapterRepairInput(ChapterConsistencyInput):
    """原文修复使用的原文、补充解释和检查依据。"""

    consistency: ChapterRepairBasis = Field(description="同一原文和解释版本的检查结果及修复选择")


class ChapterRepairRequest(ChapterRepairInput):
    """原文优化的提交回执标识和输入。"""

    request_id: str = Field(description="业务操作的请求标识", min_length=1, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")


class AssetAnalysisInput(BaseModel):
    """以编辑器中的描述和上下文分析资产设定。"""

    model_config = ConfigDict(extra="forbid")
    description: str = Field(description="本次分析使用的资产描述", min_length=1)
    context: str | None = Field(default=None, description="资产名称或补充上下文")

    @field_validator("description")
    @classmethod
    def validate_description(cls, value: str) -> str:
        """保留证据定位需要的原文，同时拒绝纯空白输入。"""
        if not value.strip():
            raise ValueError("请先输入描述")
        return value


class AssetAnalysisRequest(AssetAnalysisInput):
    """提交或重放一次资产分析。"""

    request_id: str = Field(description="业务操作的请求标识", min_length=1, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")


def _simplify(llm: BaseChatModel, inputs: SimplificationInput) -> ScriptSimplificationResult:
    return ScriptSimplifierAgent(llm).extract(script_text=inputs.script_text)


def _check_consistency(llm: BaseChatModel, inputs: ChapterConsistencyInput) -> ScriptConsistencyCheckResult:
    return check_consistency(llm, inputs.model_dump(mode="json"))


def _optimize_source(llm: BaseChatModel, inputs: ChapterRepairInput) -> ScriptOptimizationResult:
    args = inputs.model_dump(mode="json")
    args["source_explanations"] = validate_repair_input(inputs.script_text, args["consistency"], args["source_explanations"])
    return optimize_source(llm, args)


SCRIPT_SIMPLIFICATION = OneShotAgent("script_simplify", 1, SimplificationInput, ScriptSimplificationResult, _simplify)
SCRIPT_CONSISTENCY = OneShotAgent("script_consistency", 1, ChapterConsistencyInput, ScriptConsistencyCheckResult, _check_consistency)
SCRIPT_REPAIR = OneShotAgent("script_optimize", 1, ChapterRepairInput, ScriptOptimizationResult, _optimize_source)


def _divide_chapter(llm: BaseChatModel, inputs: DivisionTaskInput) -> DivisionResult:
    from app.services.directing.ai import generate_directing_result

    return generate_directing_result("directing_divide", llm, inputs.model_dump(mode="json"))


def _check_chapter_shooting(llm: BaseChatModel, inputs: ShootingCheckInput) -> ShootingCheckReport:
    from app.services.directing.ai import generate_directing_result

    return generate_directing_result("directing_shooting_check", llm, inputs.model_dump(mode="json"))


CHAPTER_DIVISION = OneShotAgent("directing_divide", 1, DivisionTaskInput, DivisionResult, _divide_chapter)
CHAPTER_SHOOTING_CHECK = OneShotAgent("directing_shooting_check", 1, ShootingCheckInput, ShootingCheckReport, _check_chapter_shooting)

def _extract_scene_objects(llm: BaseChatModel, inputs: SceneObjectExtractionInput) -> SceneObjectExtraction:
    from app.services.directing.ai import generate_directing_result

    return generate_directing_result("directing_object_extract", llm, inputs.model_dump(mode="json"))


def _check_saved_storyboard(llm: BaseChatModel, inputs: SavedStoryboardCheckInput) -> StoryboardReviewReport:
    from app.services.directing.storyboard_review import review_storyboard
    from app.services.directing.existing_storyboard_check import saved_review_inputs

    return review_storyboard(llm, saved_review_inputs(inputs.document))


SCENE_OBJECT_EXTRACTION = OneShotAgent("directing_object_extract", 1, SceneObjectExtractionInput, SceneObjectExtraction, _extract_scene_objects)
SAVED_STORYBOARD_CHECK = OneShotAgent("directing_storyboard_check", 1, SavedStoryboardCheckInput, StoryboardReviewReport, _check_saved_storyboard)


ASSET_ANALYSIS_AGENTS = {
    "actor": OneShotAgent(
        "script_character_portrait", 1, AssetAnalysisInput, CharacterPortraitAnalysisResult,
        lambda llm, inputs: CharacterPortraitAnalysisAgent(llm).analyze_character_description(
            character_description=inputs.description, character_context=inputs.context),
    ),
    "scene": OneShotAgent(
        "script_scene_info", 1, AssetAnalysisInput, SceneInfoAnalysisResult,
        lambda llm, inputs: SceneInfoAnalysisAgent(llm).analyze_scene_description(
            scene_description=inputs.description, scene_context=inputs.context),
    ),
    "prop": OneShotAgent(
        "script_prop_info", 1, AssetAnalysisInput, PropInfoAnalysisResult,
        lambda llm, inputs: PropInfoAnalysisAgent(llm).analyze_prop_description(
            prop_description=inputs.description, prop_context=inputs.context),
    ),
    "costume": OneShotAgent(
        "script_costume_info", 1, AssetAnalysisInput, CostumeInfoAnalysisResult,
        lambda llm, inputs: CostumeInfoAnalysisAgent(llm).analyze_costume_description(
            costume_description=inputs.description, costume_context=inputs.context),
    ),
}
ONE_SHOT_AGENTS = {
    (agent.key, agent.version): agent
    for agent in (
        SCRIPT_SIMPLIFICATION, SCRIPT_CONSISTENCY, SCRIPT_REPAIR, CHAPTER_DIVISION, CHAPTER_SHOOTING_CHECK,
        SCENE_OBJECT_EXTRACTION, SAVED_STORYBOARD_CHECK, *ASSET_ANALYSIS_AGENTS.values(),
    )
}


async def find_one_shot_request(
    db: AsyncSession, *, operation: OneShotAgent, request_id: str, request_payload: dict,
    target_type: str, target_id: str,
) -> TaskCreatedRead | None:
    """Match a replay against the original request even if server-owned inputs changed."""
    existing = await db.scalar(select(Task).where(
        Task.kind == operation.key, Task.target_type == target_type, Task.target_id == target_id,
        Task.input_snapshot["agent_request_id"].as_string() == request_id,
    ))
    if existing is None:
        return None
    if existing.input_snapshot.get("agent_request", existing.input_snapshot["agent_input"]) != request_payload:
        raise HTTPException(409, detail="task_request_conflict")
    return TaskCreatedRead(task_id=existing.id, status=TaskStatus(existing.status), reused=True)


async def submit_one_shot_task(
    db: AsyncSession, *, operation: OneShotAgent, request_id: str, inputs: BaseModel,
    target_type: str, target_id: str, project_id: str | None, metadata: dict,
    reject_active: bool, model_id: str | None = None, request_payload: dict | None = None,
    title: str | None = None, snapshot_metadata: dict | None = None,
) -> TaskCreatedRead:
    """在调用方锁定业务目标后处理请求重放与受理。"""
    payload = operation.input_type.model_validate(inputs.model_dump()).model_dump(mode="json")
    replay = await find_one_shot_request(
        db, operation=operation, request_id=request_id,
        request_payload=payload if request_payload is None else request_payload,
        target_type=target_type, target_id=target_id,
    )
    if replay is not None:
        return replay
    if reject_active:
        active = await db.scalar(select(Task).where(
            Task.target_type == target_type, Task.target_id == target_id, Task.kind == operation.key,
            Task.status.in_((TaskStatus.queued, TaskStatus.running)),
        ).limit(1))
        if active is not None:
            raise HTTPException(409, detail="task_target_busy")

    if model_id is None:
        settings = await db.get(ModelSettings, 1)
        model_id = settings.default_text_model_id if settings else None
    model = await db.get(Model, model_id) if model_id else None
    if model is None or model.category != ModelCategoryKey.text:
        raise HTTPException(400, detail="model_unavailable")
    provider = await db.get(Provider, model.provider_id)
    if provider is None:
        raise HTTPException(400, detail="model_unavailable")
    config = resolve_provider_config_from_provider(provider=provider, category=ModelCategoryKey.text)
    basis = freeze_model_execution(model, provider, config)
    snapshot = {
        **(snapshot_metadata or {}),
        "agent_request_id": request_id, "agent_input": payload, "agent_output_version": operation.version,
        "task_public_metadata": metadata, "model_execution_basis": basis.model_dump(mode="json"),
    }
    presentation = operation.presentation
    if presentation is not None:
        snapshot["task_result_presentation"] = presentation.model_dump(mode="json")
    if request_payload is not None:
        snapshot["agent_request"] = request_payload
    public_text_field = None
    if operation.public_text_field and describe_operation(
        basis.provider_key, basis.model_name, ModelCapabilityProfile.model_validate(basis.capability_profile or {}),
        operation="chat",
    ).features.native_streaming:
        public_text_field = operation.public_text_field
    task = await TaskService(db).submit(
        kind=operation.key, title=title or operation.key, target_type=target_type, target_id=target_id,
        project_id=project_id, provider_id=provider.id, snapshot=snapshot, public_text_field=public_text_field,
    )
    return TaskCreatedRead(task_id=task.id, status=TaskStatus(task.status))

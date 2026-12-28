"""注册一次性 Agent，供任务执行和业务工具共同调用。"""

from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Generic, Literal, TypeVar

from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import HumanMessage, SystemMessage
from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.chains.agents import (
    CharacterPortraitAnalysisAgent, CostumeInfoAnalysisAgent, PropInfoAnalysisAgent, SceneInfoAnalysisAgent,
)
from app.chains.agents.script_simplifier_agent import ScriptSimplifierAgent
from app.core.contracts.asset_analysis import (
    CharacterPortraitAnalysisResult, CostumeInfoAnalysisResult, PropInfoAnalysisResult, SceneInfoAnalysisResult,
)
from app.core.contracts.chapter_idea import IdeaCandidate, IdeaInput
from app.core.contracts.directing.scene_objects import ChapterClueInput, ChapterClues
from app.core.contracts.directing.scene_objects import OrganizationInput, OrganizationResult, SceneObjectExtraction, SceneObjectExtractionInput
from app.core.contracts.directing.scene_storyboard import SavedStoryboardCheckInput, StoryboardReviewReport
from app.core.contracts.directing.shooting_preparation import ShootingCheckInput, ShootingCheckReport
from app.core.contracts.directing.workspace import DivisionResult, DivisionTaskInput, NoteExtractionInput, NoteExtractionResult
from app.core.contracts.source_analysis import AnalysisInput, AnalysisResult
from app.services.chapters.analysis import analyze
from app.core.contracts.task import validate_public_text_field
from app.core.contracts.task_presentation import TaskResultPresentation
from app.schemas.skills.script_processing import (
    ScriptConsistencyCheckResult, ScriptConsistencyIssue, CheckedRepair, ScriptSimplificationResult,
)
from app.schemas.source_explanations import SourceExplanation
from app.services.chapters.direction_agent import DirectionScope, DirectionResult, direct
from app.services.chapters.script_operations import check_consistency, optimize_source, validate_repair_input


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
    """精简使用提交时的原文，包括尚未保存的编辑。"""

    model_config = ConfigDict(extra="forbid")
    script_text: str = Field(description="待精简的完整原文", min_length=1)

    @field_validator("script_text")
    @classmethod
    def validate_source(cls, value: str) -> str:
        """保留原文空白，同时拒绝纯空白输入。"""
        if not value.strip():
            raise ValueError("请先输入原文")
        return value


class EditorTarget(BaseModel):
    """沿用无归属的旧请求，新建稿同时提供项目与本机稿标识。"""

    request_id: str = Field(description="业务操作的请求标识", min_length=1, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")
    chapter_id: str | None = Field(default=None, min_length=1, max_length=64)
    project_id: str | None = Field(default=None, min_length=1, max_length=64)
    draft_id: str | None = Field(default=None, min_length=1, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")


class TextSimplificationRequest(SimplificationInput, EditorTarget):
    """提交或重放一次文本精简，章节身份仅用于任务归属。"""


class ChapterConsistencyInput(SimplificationInput):
    """检查章节原文时使用的补充解释。"""

    source_explanations: list[SourceExplanation] = Field(default_factory=list, description="本次检查的补充解释")


class ChapterConsistencyRequest(ChapterConsistencyInput, EditorTarget):
    """原文一致性检查的提交回执标识和输入。"""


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


class ChapterRepairRequest(ChapterRepairInput, EditorTarget):
    """原文优化的提交回执标识和输入。"""

    check_task_id: str | None = Field(None, min_length=1, max_length=64, description="原检查任务。仅旧请求回放可省略。")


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
    from app.services.llm.task_dispatch import RetryDispatch
    agent = ScriptSimplifierAgent(llm)
    try:
        return agent.extract(script_text=inputs.script_text)
    except RetryDispatch as retry:
        if retry.reason == "technical_retry":
            return agent.extract(script_text=inputs.script_text)
        return agent.format_output(agent.run(script_text=inputs.script_text))


def _check_consistency(llm: BaseChatModel, inputs: ChapterConsistencyInput) -> ScriptConsistencyCheckResult:
    return check_consistency(llm, inputs.model_dump(mode="json"))


def _optimize_source(llm: BaseChatModel, inputs: ChapterRepairInput) -> CheckedRepair:
    args = inputs.model_dump(mode="json")
    args["source_explanations"] = validate_repair_input(inputs.script_text, args["consistency"], args["source_explanations"])
    return optimize_source(llm, args)


def _write_candidate(llm: BaseChatModel, inputs: IdeaInput) -> IdeaCandidate:
    """生成一份候选，无工具、外部资料或写回权限。"""
    reply = llm.invoke([
        SystemMessage(content=(
            '仅根据本章创意 idea 和当前稿 draft 创作一份本章完整候选稿。保留已有重要决定。'
            'suggestion 只指导本次表达，不是剧情事实、长期要求或授权。与已有决定冲突时保留原决定。'
            '只返回 JSON 对象 {"candidate":"完整候选正文"}，不附加解释或 Markdown 标记。'
        )),
        HumanMessage(content=inputs.model_dump_json()),
    ])
    return IdeaCandidate.model_validate_json(reply.content)


PLAN_DIRECTION = OneShotAgent("shooting_direction", 1, DirectionScope, DirectionResult, direct)
CHAPTER_IDEA = OneShotAgent("chapter_idea", 1, IdeaInput, IdeaCandidate, _write_candidate)
SOURCE_ANALYSIS = OneShotAgent("chapter_analysis", 1, AnalysisInput, AnalysisResult, analyze)
SCRIPT_SIMPLIFICATION = OneShotAgent("script_simplify", 1, SimplificationInput, ScriptSimplificationResult, _simplify)
SCRIPT_CONSISTENCY = OneShotAgent("script_consistency", 1, ChapterConsistencyInput, ScriptConsistencyCheckResult, _check_consistency)
SCRIPT_REPAIR = OneShotAgent("script_optimize", 1, ChapterRepairInput, CheckedRepair, _optimize_source)


def _divide_chapter(llm: BaseChatModel, inputs: DivisionTaskInput) -> DivisionResult:
    from app.services.directing.ai import generate_directing_result

    args = inputs.model_dump(mode="json")
    if inputs.storyboard_division and inputs.understanding is not None:
        from app.services.chapters.analysis import supplement_division
        args['understanding'] = supplement_division(llm, inputs)
    from app.output_tracing import division_generation
    with division_generation():
        return generate_directing_result("directing_divide", llm, args)


def _check_chapter_shooting(llm: BaseChatModel, inputs: ShootingCheckInput) -> ShootingCheckReport:
    from app.services.directing.ai import generate_directing_result

    return generate_directing_result("directing_shooting_check", llm, inputs.model_dump(mode="json"))


CHAPTER_DIVISION = OneShotAgent("directing_divide", 1, DivisionTaskInput, DivisionResult, _divide_chapter)
CHAPTER_SHOOTING_CHECK = OneShotAgent("directing_shooting_check", 1, ShootingCheckInput, ShootingCheckReport, _check_chapter_shooting)

def _extract_shooting_notes(llm, inputs):
    from app.services.directing.ai import generate_directing_result

    return generate_directing_result('directing_note_extract', llm, inputs.model_dump(mode='json'))


NOTE_EXTRACTION = OneShotAgent('directing_note_extract', 1, NoteExtractionInput, NoteExtractionResult, _extract_shooting_notes)


def _chapter_clues(llm, inputs):
    from app.services.directing.ai import generate_directing_result

    return generate_directing_result('directing_chapter_clues', llm, inputs.model_dump(mode='json'))


def _extract_scene_objects(llm: BaseChatModel, inputs: SceneObjectExtractionInput) -> SceneObjectExtraction:
    from app.services.directing.ai import generate_directing_result

    return generate_directing_result("directing_object_extract", llm, inputs.model_dump(mode="json"))


def _check_saved_storyboard(llm: BaseChatModel, inputs: SavedStoryboardCheckInput) -> StoryboardReviewReport:
    from app.services.directing.storyboard_review import review_storyboard
    from app.services.directing.existing_storyboard_check import saved_review_inputs

    return review_storyboard(llm, saved_review_inputs(inputs.document))


def _organize_objects(llm, inputs):
    from app.services.directing.ai import generate_directing_result

    return generate_directing_result('directing_object_organize', llm, inputs.model_dump(mode='json'))


CHAPTER_CLUES = OneShotAgent('directing_chapter_clues', 1, ChapterClueInput, ChapterClues, _chapter_clues)
OBJECT_ORGANIZATION = OneShotAgent('directing_object_organize', 1, OrganizationInput, OrganizationResult, _organize_objects)
SCENE_OBJECT_EXTRACTION = OneShotAgent("directing_object_extract", 1, SceneObjectExtractionInput, SceneObjectExtraction, _extract_scene_objects)
SAVED_STORYBOARD_CHECK = OneShotAgent("directing_storyboard_check", 1, SavedStoryboardCheckInput, StoryboardReviewReport, _check_saved_storyboard)


def _asset_analysis_agent(key, output_type, analyze):
    """资产分析最多按调度许可技术重试一次，沿用同一发送检查、请求额度和候选校验。"""
    def execute(llm, inputs):
        from app.services.llm.task_dispatch import RetryDispatch

        try:
            return analyze(llm, inputs)
        except RetryDispatch as retry:
            if retry.reason != "technical_retry":
                raise
            return analyze(llm, inputs)

    return OneShotAgent(key, 1, AssetAnalysisInput, output_type, execute)


ASSET_ANALYSIS_AGENTS = {
    "actor": _asset_analysis_agent(
        "script_character_portrait", CharacterPortraitAnalysisResult,
        lambda llm, inputs: CharacterPortraitAnalysisAgent(llm).analyze_character_description(
            character_description=inputs.description, character_context=inputs.context),
    ),
    "scene": _asset_analysis_agent(
        "script_scene_info", SceneInfoAnalysisResult,
        lambda llm, inputs: SceneInfoAnalysisAgent(llm).analyze_scene_description(
            scene_description=inputs.description, scene_context=inputs.context),
    ),
    "prop": _asset_analysis_agent(
        "script_prop_info", PropInfoAnalysisResult,
        lambda llm, inputs: PropInfoAnalysisAgent(llm).analyze_prop_description(
            prop_description=inputs.description, prop_context=inputs.context),
    ),
    "costume": _asset_analysis_agent(
        "script_costume_info", CostumeInfoAnalysisResult,
        lambda llm, inputs: CostumeInfoAnalysisAgent(llm).analyze_costume_description(
            costume_description=inputs.description, costume_context=inputs.context),
    ),
}
ONE_SHOT_AGENTS = {
    (agent.key, agent.version): agent
    for agent in (
        CHAPTER_IDEA, SOURCE_ANALYSIS, SCRIPT_SIMPLIFICATION, SCRIPT_CONSISTENCY, SCRIPT_REPAIR, CHAPTER_DIVISION, CHAPTER_SHOOTING_CHECK,
        SCENE_OBJECT_EXTRACTION, CHAPTER_CLUES, NOTE_EXTRACTION, PLAN_DIRECTION, OBJECT_ORGANIZATION, SAVED_STORYBOARD_CHECK, *ASSET_ANALYSIS_AGENTS.values(),
    )
}

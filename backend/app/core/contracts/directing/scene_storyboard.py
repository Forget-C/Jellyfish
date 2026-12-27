"""场次分镜任务的语义输出与可应用的共同画布候选。"""

from typing import Literal

from pydantic import Field, PrivateAttr

from app.core.contracts.directing.common import Contract, Identity, Text
from app.core.contracts.directing.scene_objects import SceneObjectTaskRead
from app.core.contracts.generation_canvas import CanvasStoryboardMode, StoryboardBoundaryState
from app.core.contracts.model_capabilities import VideoOperationMode
from app.schemas.generation_canvas import CanvasDocument, CanvasModelCapability


MAX_SHOT_DESIGNS = 30
MAX_SCENE_DESIGNS = 160


class StoryboardRequest(Contract):
    """显式创建目标画布并提交一次文本分镜。"""

    request_id: Identity
    name: str = Field(default='', max_length=255)
    text_model_id: Identity | None = None
    production_model_id: Identity | None = None
    pending_modality: Literal['image', 'video'] | None = Field(default=None, exclude_if=lambda value: value is None)
    mode: CanvasStoryboardMode = 'complete'
    basis_token: str | None = Field(default=None, min_length=64, max_length=64, exclude_if=lambda value: value is None)
    use_saved_objects: bool = Field(default=False, exclude_if=lambda value: not value)
    interactive: bool = Field(default=False, exclude_if=lambda value: not value)


class StoryboardBasisObject(Contract):
    """供用户核对的实际对象与参考身份，不返回项目资产目录。"""

    id: Identity
    name: str
    excerpt: str
    kind: Literal['character', 'scene', 'prop']
    asset_id: Identity | None = None
    asset_name: str | None = None
    image_file_id: Identity | None = None
    reference_unavailable: bool = False
    reference_state: Literal['ready', 'unassociated', 'missing', 'unavailable'] | None = None


class StoryboardFrozenBasis(Contract):
    """原任务采用的场次摘录、拍摄解释和对象身份。"""

    source_text: str
    shooting_notes: list[dict] = Field(default_factory=list)
    objects: list[StoryboardBasisObject]
    production_model_name: str | None = Field(default=None, exclude_if=lambda value: value is None)
    production_capability: CanvasModelCapability | None = Field(default=None, exclude_if=lambda value: value is None)


class StoryboardBasis(StoryboardFrozenBasis):
    """提交时以同一来源、准备修订及参考身份重新核对。"""

    token: str
    source_changed: bool
    preparation_revision: int
    preparation_stale: bool
    object_task_active: bool


class StoryboardScope(Contract):
    """明确的拍摄适用声明；空镜头列表表示所属镜头或全场。"""

    shot_ids: list[Identity] = Field(default_factory=list, max_length=30)
    phase: Literal['all', 'image', 'video', 'sound', 'postproduction'] = 'all'
    condition_id: Identity | None = None
    occurrence_ids: list[Identity] = Field(default_factory=list, max_length=30)


class StoryboardDependency(Contract):
    """设计引用的是逻辑字段；组装时按制作范围展开适用内容。"""

    design_id: Identity
    field_id: Identity
    relation: Literal['context', 'event'] = 'context'
    candidate: bool = False


class StoryboardField(Contract):
    """设计内容、理由及原样摘录，服务端核对原文出处。"""

    state: Literal['fact', 'proposal', 'undecided', 'absent', 'not_applicable']
    purpose: Literal['background', 'design', 'constraint'] = 'design'
    text: str = Field(default='', max_length=4000)
    excerpt: str = Field(default='', max_length=4000)
    reason: str = Field(default='', max_length=1000)
    scope: StoryboardScope | None = None
    dependencies: list[StoryboardDependency] = Field(default_factory=list, max_length=20)


class StoryboardObject(Contract):
    """准备后补发现的对象，不允许模型分配真实资产或文件。"""

    id: Identity
    kind: Literal['character', 'scene', 'prop']
    name: Text = Field(max_length=255)
    excerpt: Text = Field(max_length=1500)
    importance: Literal['detail', 'optional', 'required'] = Field(default='optional', exclude_if=lambda value: value == 'optional')
    appearance: Text | None = Field(default=None, max_length=32, exclude_if=lambda value: value is None)


class StoryboardDesign(Contract):
    """分镜业务主题，按实际适用范围写入对应制作提示词。"""

    id: Identity
    topic: str
    object_id: Identity | None = None
    adoption: Literal['model', 'dependency'] = 'model'
    fields: dict[str, StoryboardField] = Field(default_factory=dict, max_length=32)


class StoryboardOccurrence(Contract):
    """同一故事镜头内可独立制作的片段及实际参与、条件。"""

    id: Identity
    excerpt: Text = Field(max_length=4000)
    object_ids: list[Identity] | None = Field(default=None, max_length=50)
    condition_ids: list[Identity] = Field(default_factory=list, max_length=20)


class StoryboardProductionSegment(Contract):
    """组织能力只安排既有动作的分段时间与有效画幅。"""

    id: Identity
    excerpt: Text = Field(max_length=4000)
    seconds: int | None = Field(default=None, gt=0)
    ratio: str = Field(max_length=16)
    resolution: str | None = Field(default=None, max_length=32)
    mode: VideoOperationMode | None = None
    start_state: StoryboardBoundaryState | None = None
    end_state: StoryboardBoundaryState | None = None
    cut_reason: str | None = Field(default=None, min_length=1, max_length=500)


class StoryboardProductionOption(Contract):
    """Known legal outputs for one reference mode and resolution."""

    mode: VideoOperationMode
    resolution: str | None = None
    ratios: list[str]
    seconds: list[int]


class StoryboardProductionConflict(Contract):
    """Why the current production model could not preserve a retained story shot."""

    shot_id: Identity
    model_id: Identity
    estimated_seconds: int | None = None
    requirements: Text
    modes: list[VideoOperationMode] = Field(default_factory=list)
    available_options: list[StoryboardProductionOption] = Field(default_factory=list)
    retime_seconds: int | None = Field(default=None, gt=0, le=600, exclude_if=lambda value: value is None)
    attempted_segments: list[StoryboardProductionSegment] = Field(default_factory=list)


class StoryboardOrganizedShot(Contract):
    """按原序组织一个超限或有独立出现项的镜头。"""

    id: Identity
    segments: list[StoryboardProductionSegment] = Field(min_length=1, max_length=16)
    extension_reason: Text | None = Field(default=None, max_length=500)


class StoryboardOrganization(Contract):
    """同一工作台文本任务按需调用的组织输出。"""

    shots: list[StoryboardOrganizedShot] = Field(min_length=1, max_length=30)


class StoryboardShot(Contract):
    """按原文顺序组织唯一的故事镜头及制作依据。"""

    id: Identity
    excerpt: Text = Field(max_length=4000)
    object_ids: list[Identity] = Field(default_factory=list, max_length=50)
    narrative_role: StoryboardField | None = None
    visible_result: StoryboardField | None = None
    estimated_duration: StoryboardField | None = None
    beat: StoryboardField | None = None
    estimated_seconds: int | None = Field(default=None, gt=0, le=600)
    condition_ids: list[Identity] = Field(default_factory=list, max_length=20)
    occurrences: list[StoryboardOccurrence] = Field(default_factory=list, max_length=16)
    planned_frame_mode: Literal['first_frame', 'first_last_frames'] | None = Field(default=None, exclude_if=lambda value: value is None)
    designs: list[StoryboardDesign] = Field(default_factory=list, max_length=MAX_SHOT_DESIGNS)


class SceneStoryboard(Contract):
    """临时分镜结构，只进入任务记录与确定性建卡。"""

    missed_objects: list[StoryboardObject] = Field(default_factory=list, max_length=100)
    shots: list[StoryboardShot] = Field(min_length=1, max_length=30)
    designs: list[StoryboardDesign] = Field(default_factory=list, max_length=MAX_SCENE_DESIGNS)
    conditions: dict[Identity, Text] = Field(default_factory=dict, max_length=40)
    _production: dict[str, list[StoryboardProductionSegment]] = PrivateAttr(default_factory=dict)
    _production_conflicts: list[StoryboardProductionConflict] = PrivateAttr(default_factory=list)

    @property
    def production_conflicts(self) -> list[StoryboardProductionConflict]:
        """Retained constraints are server decisions, outside the story draft."""
        return self._production_conflicts

    def attach_production(self, organization: StoryboardOrganization) -> None:
        """组织结果来自同一任务内第二步验证，不能由提取响应写入。"""
        self._production = {shot.id: shot.segments for shot in organization.shots}

    def production_segments(self, shot_id: str) -> list[StoryboardProductionSegment]:
        """返回该镜头已经过校验的制作片段。"""
        return self._production.get(shot_id, [])


class StoryboardCandidate(Contract):
    """验证后的首批共同文档和目标修订，编辑仍走共同保存。"""

    base_revision: int
    document: CanvasDocument

    @classmethod
    def from_task_result(cls, result: dict) -> 'StoryboardCandidate':
        """Expose the candidate without internal review checkpoint data."""
        return cls.model_validate({key: result[key] for key in ('base_revision', 'document')})


class StoryboardRepairTarget(Contract):
    """Identify one field in a logical draft; the server determines edit eligibility."""

    shot_id: Identity | None = None
    design_id: Identity | None = None
    field_id: Identity

    @property
    def key(self) -> tuple[str | None, str | None, str]:
        """Use the complete field identity when validating the repair scope."""
        return self.shot_id, self.design_id, self.field_id


class StoryboardRepairEdit(StoryboardRepairTarget):
    """Replace proposal text only, leaving its evidence and relations intact."""

    text: Text = Field(max_length=4000)


class StoryboardRepairResult(Contract):
    """No patch may edit more than the declared fields or alter the draft shape."""

    edits: list[StoryboardRepairEdit] = Field(max_length=60)


class StoryboardReviewIssue(Contract):
    """Semantic findings cite existing draft shots and give a concrete remedy."""

    kind: Literal['conflict', 'insufficient_basis', 'suggestion']
    shot_ids: list[Identity] = Field(min_length=1, max_length=30)
    requirements: Text = Field(max_length=1200)
    suggestion: Text = Field(max_length=1200)
    prompt_unit_ids: list[Identity] = Field(default_factory=list, max_length=30)
    repair_targets: list[StoryboardRepairTarget] = Field(default_factory=list, max_length=60)


class SavedStoryboardCheckInput(Contract):
    """检查冻结的已保存设计及其连续性证据。"""

    document: CanvasDocument = Field(description="待检查的已保存分镜画布")
    revision: int = Field(ge=0, description="画布保存修订")


class StoryboardReviewReport(Contract):
    """A successful semantic inspection may still report blocking conflicts."""

    issues: list[StoryboardReviewIssue] = Field(max_length=100)

    @property
    def state(self) -> Literal['passed', 'warning', 'conflict']:
        """Derive the verdict from findings rather than trusting an independent flag."""
        if any(issue.kind == 'conflict' for issue in self.issues):
            return 'conflict'
        return 'warning' if any(issue.kind == 'insufficient_basis' for issue in self.issues) else 'passed'


class StoryboardTaskSummary(SceneObjectTaskRead):
    """轻量任务状态，用于离开后恢复查看。"""

    canvas_id: Identity
    candidate_available: bool = False
    retry_of_task_id: Identity | None = None
    review_state: Literal['pending', 'incomplete', 'passed', 'warning', 'conflict', 'accepted', 'stale'] | None = None


class StoryboardRepairChange(Contract):
    """One verified proposal edit, retained independently of the final verdict."""

    shot_id: Identity | None = None
    design_id: Identity | None = None
    field_id: Identity
    before: str
    after: str


class StoryboardRepairDetails(Contract):
    """An attempt is not evidence that a repair or its recheck succeeded."""

    status: Literal['attempted', 'applied', 'no_change', 'rejected', 'unavailable']
    reason: str = ''
    before_review: StoryboardReviewReport
    changes: list[StoryboardRepairChange] = Field(default_factory=list)


class StoryboardTaskRead(StoryboardTaskSummary):
    """真实任务状态及可核对的保留草案或审查候选。"""

    interactive: bool = Field(default=False, exclude_if=lambda value: not value)
    frozen_basis: StoryboardFrozenBasis | None = Field(default=None, exclude_if=lambda value: value is None)
    structure_issues: list[str] = Field(default_factory=list)
    repair_details: StoryboardRepairDetails | None = None
    pending_application: bool = False
    candidate: StoryboardCandidate | None = None
    review: StoryboardReviewReport | None = None
    accepted_conflict_ids: list[Identity] = Field(default_factory=list)
    saved_check: bool = False
    reviewed_overwrite_productions: bool = Field(default=False, exclude_if=lambda value: not value)
    reviewed_overwrite_card_ids: list[Identity] = Field(default_factory=list)
    production_conflicts: list[StoryboardProductionConflict] = Field(default_factory=list, exclude_if=lambda value: not value)
    production_base_revision: int | None = Field(default=None, exclude_if=lambda value: value is None)


class StoryboardProductionRequest(Contract):
    """Authorize planning on an applied design at the specified canvas revision."""

    request_id: Identity
    expected_revision: int = Field(ge=0)
    production_model_id: Identity


class StoryboardCheckRequest(Contract):
    """Inspect the exact saved revision selected by the workbench user."""

    request_id: Identity
    expected_revision: int = Field(ge=0)


class StoryboardPlanReview(Contract):
    """Select the exact saved canvas and overwrite choice to review."""

    overwrite_productions: bool = Field(default=False, exclude_if=lambda value: not value)
    expected_revision: int = Field(ge=0)
    overwrite_card_ids: list[Identity] = Field(default_factory=list, max_length=2000)


class StoryboardTargetedRepair(StoryboardPlanReview):
    """Explicitly request a new attempt for one reviewed conflict."""

    conflict_id: Identity
    review_token: str = Field(min_length=64, max_length=64)


class StoryboardStructureOption(Contract):
    """A proposed association correction requiring an explicit creative choice."""

    id: Identity
    title: Text = Field(max_length=160)
    impact: Text = Field(max_length=1200)
    instruction: Text = Field(max_length=1200)


class StoryboardRetry(Contract):
    """使用失败任务的原配置，在同一目标上提交新的文本任务。"""

    accept_duplicate_for_task_id: Identity | None = Field(
        default=None, description='仅接受指定原任务唯一未决模型调用的重复计费风险，只适用于本次原范围关联重试。')
    request_id: Identity
    basis_token: str | None = Field(default=None, min_length=64, max_length=64)
    use_saved_objects: bool = False
    regenerate: bool = False
    correction_notes: str = Field(default="", max_length=2000)
    structure_choice_id: Identity | None = None
    targeted_repair: StoryboardTargetedRepair | None = Field(default=None, exclude_if=lambda value: value is None)
    review_plan: StoryboardPlanReview | None = Field(default=None, exclude_if=lambda value: value is None)


class StoryboardUserIssue(Contract):
    """User-facing explanation resolved only from the retained draft."""

    title: str
    explanation: str
    decision: str
    context: str = ''


class StoryboardAttemptRead(Contract):
    """One task's outcome; it does not describe unresolved draft validation issues."""

    task_id: Identity
    created_at: str
    status: str
    title: str
    reason: str
    correction_notes: str = ''
    diagnostics: list[str] = Field(default_factory=list)


class StoryboardRetryBasis(Contract):
    """本次重试实际可采用的依据与沿用的模型配置。"""

    canvas_id: Identity
    basis: StoryboardBasis
    source_kind: Literal['fixed', 'confirmed_scene']
    mode: CanvasStoryboardMode
    text_model_name: str
    production_model_id: Identity | None = None
    production_model_name: str | None = None
    pending_modality: Literal['image', 'video']
    prompt_only: bool = False
    production_only: bool = Field(default=False, exclude_if=lambda value: not value)
    review_only: bool = False
    review_basis_changed: bool = False
    review_diff: "StoryboardDiff | None" = None
    structure_only: bool = False
    local_correction: bool = Field(default=False, exclude_if=lambda value: not value)
    structure_issues: list[str] = Field(default_factory=list)
    user_issues: list[StoryboardUserIssue] = Field(default_factory=list)
    current_attempt: StoryboardAttemptRead | None = None
    history: list[StoryboardAttemptRead] = Field(default_factory=list)
    previous_correction_notes: str = ""
    structure_options: list[StoryboardStructureOption] = Field(default_factory=list)


class StoryboardApplication(Contract):
    """Apply only the revision and manual choices the user reviewed."""

    expected_revision: int = Field(ge=0)
    overwrite_card_ids: list[Identity] = Field(default_factory=list, max_length=2000)
    overwrite_productions: bool = Field(default=False, exclude_if=lambda value: not value)
    confirmed_auto_stack_ids: list[Identity] = Field(default_factory=list, max_length=2000)
    review_token: str | None = Field(default=None, min_length=64, max_length=64)
    accepted_conflict_ids: list[Identity] = Field(default_factory=list, max_length=100)


class StoryboardDiffCard(Contract):
    """A card-level change or a preserved card with affected references."""

    id: Identity
    type: str
    type_name: str
    name: str
    manually_edited: bool = False
    lost_targets: list[str] = Field(default_factory=list)


class StoryboardDiffStack(Contract):
    """A saved stack that is affected by the exact storyboard application."""

    id: Identity
    name: str


class StoryboardConflictChoice(Contract):
    """A specific conflict and any applicable prior decision."""

    id: Identity
    issue: StoryboardReviewIssue
    previously_accepted: bool = False
    can_repair: bool = False


class StoryboardContinuityDiff(Contract):
    """Bind conflict selection to the compared design and adoption plan."""

    token: str
    stale: bool = False
    can_review_plan: bool = False
    conflicts: list[StoryboardConflictChoice] = Field(default_factory=list)


class StoryboardDiff(Contract):
    """The effect of applying the task to one saved canvas revision."""

    added: list[StoryboardDiffCard]
    modified: list[StoryboardDiffCard]
    removed: list[StoryboardDiffCard]
    orphaned: list[StoryboardDiffCard]
    source_changed: bool
    automatic_stacks: list[StoryboardDiffStack] = Field(default_factory=list)
    manual_stacks: list[StoryboardDiffStack] = Field(default_factory=list)
    continuity_review: StoryboardContinuityDiff | None = None
    production_changes: list[str] = Field(default_factory=list)
    visual_continuity_impacts: list[str] = Field(default_factory=list)


class StoryboardReextractRequest(StoryboardRequest):
    """Extract on a known target, optionally adopting a newly confirmed scene range."""

    adopt_current_source: bool = False


class StoryboardRestore(Contract):
    """Undo or redo one reviewed application through the existing document history."""

    request_id: Identity
    expected_revision: int = Field(ge=0)
    direction: Literal['undo', 'redo']
    document: dict

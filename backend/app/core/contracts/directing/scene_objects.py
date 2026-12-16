"""场次对象提取和资产参考准备的独立契约。"""

from typing import Literal

from pydantic import Field, model_validator

from app.core.contracts.directing.common import Contract, Identity, Text
from app.core.contracts.directing.workspace import AssetSummary, SourceSpan
from app.core.contracts.task import TaskStatus
from app.schemas.source_explanations import SourceExplanation


class ProductionMapping(Contract):
    """本场成员在方案中的表现方式，原型和整体由故事身份标识。"""

    relation: Literal['projection', 'part', 'group']
    identity_ids: list[str] = Field(min_length=1)
    important_ids: list[str] | None = Field(default=None, exclude_if=lambda value: value is None,
                                            description='群体必须明确指定重要角色，空列表表示全为背景成员。')
    adaptation: bool = Field(default=False, exclude_if=lambda value: not value)

    @model_validator(mode='after')
    def validate_mapping(self):
        """重要程度由导演决定，合并重要角色须另行确认改编。"""
        identities = set(self.identity_ids)
        if len(identities) != len(self.identity_ids):
            raise ValueError('请选择不同的故事身份')
        if self.relation == 'group':
            if len(identities) < 2 or self.important_ids is None:
                raise ValueError('请选择至少两个身份并核对重要角色')
            important = set(self.important_ids)
            if not important <= identities or len(important) != len(self.important_ids):
                raise ValueError('请核对群体中的重要角色')
            if bool(important) != self.adaptation:
                raise ValueError('合并重要角色须明确确认改编')
        elif len(identities) != 1 or self.important_ids is not None or self.adaptation:
            raise ValueError('请只选择一个原型或整体')
        return self


class ObjectExtractionRequest(Contract):
    """以请求身份重复核实同一次场次对象提取。"""

    request_id: Identity
    model_id: Identity | None = None


class SceneObjectAssetEvidence(Contract):
    """提交时可与对象关联的项目资产摘要。"""

    id: Identity = Field(description="资产 ID")
    kind: Literal['character', 'scene', 'prop'] = Field(description="资产类型")
    name: str = Field(description="资产名称")
    description: str = Field(description="资产描述摘要")


class ChapterClueEvidence(Contract):
    """线索与场次的关联须有该场可核实的原文。"""

    scene_id: Identity
    excerpt: Text


class ChapterClue(Contract):
    """供逐场提取理解物件、称谓、空间或动作连续性的辅助信息。"""

    summary: Text = Field(max_length=500)
    evidence: list[ChapterClueEvidence] = Field(min_length=1)


class ChapterClues(Contract):
    """可按场次定位的章节线索。"""

    clues: list[ChapterClue]


class ChapterClueInput(Contract):
    """只分析当前版本的已划分内容，不能改变划分。"""

    chapter_scenes: list[dict]
    source_notes: list[dict]
    source_explanations: list[SourceExplanation]


class SceneObjectExtractionInput(Contract):
    """从冻结的场次原文与同一版本解释中提取对象。"""

    sequence_id: Identity = Field(description="场次 ID")
    script_text: Text = Field(description="场次中的原文摘录")
    source_start: int | None = Field(description="场次摘录在章节中的起始位置")
    source_version: str = Field(description="场次所属的章节原文版本")
    source_digest: str = Field(description="场次摘录和位置的摘要")
    source_explanations: list[SourceExplanation] = Field(description="同版本原文解释")
    explanation_version: str = Field(description="解释依据版本")
    preparation_revision: int = Field(description="提交时的对象准备修订")
    object_notes: list[str] = Field(default_factory=list, exclude_if=lambda items: not items)
    known_mentions: list[dict] = Field(default_factory=list, exclude_if=lambda items: not items)
    production_suggestions: list[dict] = Field(default_factory=list, exclude_if=lambda items: not items)
    prior_members: list[dict] = Field(default_factory=list)
    chapter_clues: list[ChapterClue] = Field(default_factory=list)
    known_appearances: dict[str, dict[str, str]] | None = None
    confirmed_stories: list[SceneObjectAssetEvidence] = Field(default_factory=list, max_length=120)
    existing_assets: list[SceneObjectAssetEvidence] = Field(max_length=120, description="已核实的项目资产目录摘要")


class ExtractedSceneObject(Contract):
    """模型只描述对象和明确出处，资产身份仅是关联建议。"""

    kind: Literal['character', 'scene', 'prop']
    name: Text = Field(max_length=255)
    description: str = Field(default='', max_length=2000)
    excerpt: Text = Field(max_length=1500)
    asset_id: Identity | None = None
    story_id: Identity | None = None
    voice_device: Text | None = Field(default=None, max_length=255)
    member_of: Text | None = Field(default=None, max_length=255)
    previous_id: Identity | None = None
    previous_quote: Text | None = None
    current_quote: Text | None = None
    continuity: Literal['action', 'alias', 'identity', 'space'] | None = None
    local_group: Text | None = Field(default=None, max_length=64)
    appearance_id: Identity | None = None
    appearance_kind: Literal['age', 'costume', 'condition', 'form', 'temporary'] | None = None
    appearance_name: Text | None = Field(default=None, max_length=32)


class SceneObjectExtraction(Contract):
    """有出处的候选清单，空场可以没有对象。"""

    objects: list[ExtractedSceneObject] = Field(max_length=100)


class ExtractionIssue(Contract):
    """仅凭本场可核实的原文授权一次局部修正。"""

    kind: Literal['missing', 'split', 'alias', 'category']
    indices: list[int] = Field(max_length=100)
    excerpt: Text = Field(max_length=1500)
    reason: Text = Field(max_length=500)


class ReviewedExtraction(SceneObjectExtraction):
    """章节提取首轮同时检查制作价值，独立场次沿用原契约。"""

    issues: list[ExtractionIssue] = Field(default_factory=list, max_length=100)


class SceneObjectCandidate(Contract):
    """服务端建立故事对象身份，独立保存当前项目资源选用。"""

    id: Identity
    kind: Literal['character', 'scene', 'prop']
    name: str
    description: str
    excerpt: str
    span: SourceSpan
    backfill_task_id: Identity | None = Field(default=None, exclude_if=lambda value: value is None)
    suggested_asset_id: Identity | None = None
    suggested_story_id: Identity | None = None
    asset_id: Identity | None = None


class SceneObjectRead(SceneObjectCandidate):
    """读取当前资源主图投影；图片身份不写入场次准备。"""

    image_file_id: Identity | None = None
    reference_state: Literal['unassociated', 'missing', 'ready', 'unavailable']


class SceneObjectChoice(Contract):
    """在同一准备修订上保存明确选择。只选用项目对象，不提前固定图片。"""

    expected_revision: int = Field(gt=0)
    asset_id: Identity | None = None


class SceneObjectTaskRead(Contract):
    """只公开任务状态和已清理的错误。"""

    task_id: Identity
    status: TaskStatus
    stage: str
    error: str | None = None


class SceneObjectsRead(Contract):
    """当前候选及项目资产，无待执行或已采用的画布输入。"""

    revision: int = Field(ge=0)
    source_version: str | None = None
    source_changed: bool = False
    task: SceneObjectTaskRead | None = None
    candidate_task_id: Identity | None = None
    objects: list[SceneObjectRead]
    assets: list[AssetSummary]


class SceneObjectCandidateApplication(Contract):
    """绑定预览修订和候选依据的一次整批应用确认。"""

    expected_revision: int = Field(ge=0)
    preview_token: str = Field(min_length=64, max_length=64)


class SceneObjectCandidateReceipt(Contract):
    """重复确认返回实际保存时的修订，不覆盖之后的人工选择。"""

    task_id: Identity
    revision: int = Field(gt=0)


class SceneObjectExtractionResult(Contract):
    """Worker 保存冻结对象和采用状态。候选本身不包含人工准备选择。"""

    objects: list[SceneObjectCandidate]
    pending_application: bool
    applied_revision: int | None = None
    application: SceneObjectCandidateApplication | None = None


class SceneObjectCandidateReview(Contract):
    """冻结结果相对当前对象准备的差异，只提供整批预览依据。"""

    task: SceneObjectTaskRead
    candidate_available: bool
    revision: int = Field(ge=0)
    source_changed: bool
    is_current: bool
    applied_revision: int | None = None
    preview_token: str | None = None
    added: list[SceneObjectCandidate]
    removed: list[SceneObjectCandidate]
    modified: list[SceneObjectCandidate]
    retained_choices: list[SceneObjectCandidate]


class OrganizationInput(Contract):
    """批次结束后补入当前仍有效的成员。"""

    scenes: list[Identity]
    organization_members: list[dict] = Field(default_factory=list)
    scene_context: list[dict] = Field(default_factory=list)


class StoryLink(Contract):
    """跨场关系两端各自的证据，允许两段原文完全不同。"""

    left: Identity
    right: Identity
    basis: Literal['alias', 'action', 'continuity', 'space', 'identity', 'explanation', 'duplicate', 'detail', 'related']
    left_quote: Text
    right_quote: Text


class StoryGroup(Contract):
    """仅允许引用成员与原文证据，不接受模型创建的身份。"""

    members: list[Identity] = Field(min_length=2)
    evidence: Text
    links: list[StoryLink] = Field(default_factory=list)
    split_members: list[Identity] = Field(default_factory=list)
    counter_scene: Identity | None = None
    counter_quote: Text | None = None
    corrected_kind: Literal['scene', 'prop'] | None = None
    temporary_members: list[Identity] = Field(default_factory=list)
    formal_name: Text | None = Field(default=None, max_length=255)
    representative: Text | None = Field(default=None, max_length=255)
    description: str = Field(default='', max_length=2000)


class MemberDecision(Contract):
    """未提出归组关系的成员也需要独立判断及依据。"""

    member: Identity
    outcome: Literal['independent', 'ambiguity', 'ambiguous']
    evidence: Text


class OrganizationResult(Contract):
    """未列出的对象保持原归属，并标记未完成判断。"""

    groups: list[StoryGroup]
    checked_clues: list[str] = Field(default_factory=list)
    decisions: list[MemberDecision] = Field(default_factory=list)

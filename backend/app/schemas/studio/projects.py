"""Project/Chapter 的请求响应模型。"""

from __future__ import annotations

from hashlib import sha256
import json
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, computed_field, field_validator, model_validator

from app.schemas.studio.chapter_sources import DeletionChoice
from app.schemas.structured_script import ScriptGuidance, AdoptedScript, ScriptDraft
from app.schemas.source_explanations import chapter_basis_version
from app.schemas.source_explanations import ReferenceEvidence, SourceClassification, SourceExplanation, SourceIdentity

from app.models.studio import ChapterStatus, ProjectStyle, ProjectVisualStyle


PROJECT_STYLE_EXAMPLES = [x.value for x in ProjectStyle]


class ProjectBase(BaseModel):
    name: str = Field(..., description="项目名称")
    description: str = Field("", description="项目简介")
    style: ProjectStyle = Field(..., description="题材/风格", examples=PROJECT_STYLE_EXAMPLES)
    visual_style: ProjectVisualStyle = Field(ProjectVisualStyle.live_action, description="画面表现形式")
    seed: int = Field(0, description="随机种子")
    unify_style: bool = Field(True, description="是否统一风格")
    progress: int = Field(0, description="进度百分比（0-100）")
    default_video_ratio: str | None = Field(None, description="项目保存的默认视频比例；现行生成使用各次提交的画幅")
    stats: dict[str, Any] = Field(default_factory=dict, description="聚合统计（JSON）")


class ProjectCreate(ProjectBase):
    id: str = Field(..., description="项目 ID")

    @field_validator("id")
    @classmethod
    def valid_id(cls, value: str) -> str:
        """与持久化长度和权限资源的标识规则一致。"""
        if not value or len(value) > 64 or any(ch.isspace() for ch in value):
            raise ValueError("无效项目 ID")
        return value


class ProjectRequirements(BaseModel):
    """项目设置中的可选文字，省略保留原值，空字符串或 null 清空。"""
    creative_direction: str | None = Field(None, description="共同方向")
    directing_requirements: str | None = Field(None, description="导演要求")
    cinematography_requirements: str | None = Field(None, description="摄影要求")
    art_requirements: str | None = Field(None, description="美术要求")
    performance_requirements: str | None = Field(None, description="表演要求")
    sound_requirements: str | None = Field(None, description="声音要求")
    editing_requirements: str | None = Field(None, description="剪辑要求")


class ProjectUpdate(ProjectRequirements):
    @model_validator(mode="before")
    @classmethod
    def reject_rebinding(cls, value: Any) -> Any:
        """修改目标来自路由，禁止正文指定另一项目或租户。"""
        if isinstance(value, dict) and {"tenant_id", "project_id", "id"}.intersection(value):
            raise ValueError("项目标识和归属不可修改")
        return value

    cover_file_id: str | None = Field(None, min_length=1, max_length=64,
        description="源图片 ID，保存时克隆；显式 null 恢复默认，省略保留当前封面")
    name: str | None = None
    description: str | None = None
    style: ProjectStyle | None = Field(None, description="题材/风格", examples=PROJECT_STYLE_EXAMPLES)
    visual_style: ProjectVisualStyle | None = None
    seed: int | None = None
    unify_style: bool | None = None
    progress: int | None = None
    default_video_ratio: str | None = None
    stats: dict[str, Any] | None = None


class ProjectFacts(BaseModel):
    """项目全量统计，不受章节列表分页或单一制作阶段影响。"""

    chapters: int
    missing_source: bool
    canvases: int
    drafts: int
    awaiting_answer: int
    failed: int

    @computed_field
    @property
    def pending(self) -> int:
        """需要创作者处理的当前任务数。"""
        return self.awaiting_answer + self.failed


class ProjectRead(ProjectBase, ProjectRequirements):
    draft_instance_id: str | None = Field(None, description="区分同号重建项目的本机暂存范围")
    facts: ProjectFacts | None = None
    cover_file_id: str | None = Field(None, description="已保存的项目封面副本 ID")
    model_config = ConfigDict(from_attributes=True)

    id: str


class ChapterBase(BaseModel):
    project_id: str = Field(..., description="所属项目 ID")
    index: int = Field(..., description="章节序号（项目内唯一）")
    title: str = Field(..., description="章节标题")
    summary: str = Field("", description="章节摘要")
    raw_text: str = Field("", description="章节原文")
    source_explanations: list[SourceExplanation] | None = None
    source_classifications: list[SourceClassification] | None = None
    source_identities: list[SourceIdentity] | None = None
    condensed_text: str = Field("", description="精简原文")
    status: ChapterStatus = Field(ChapterStatus.draft, description="章节状态")


class DraftAnalysisReceipt(BaseModel):
    """明确保存时引用的本地草稿分析。"""
    task_id: str
    draft_id: UUID


class IdentityChange(BaseModel):
    """将 source 并入 target。确认值来自同一草稿的预览。"""
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    source: str = Field(min_length=1, max_length=64)
    target: str = Field(min_length=1, max_length=64)
    reason: str = Field(min_length=1, max_length=1000)
    move: list[ReferenceEvidence] | None = Field(None, min_length=1, description="按所选出处拆成新身份，省略时合并")
    confirmation: str | None = None


class IdentityImpact(BaseModel):
    """预演结果包含调整后全部章节理解，存在冲突时不能确认。"""
    reason: str
    evidence: list[dict]
    conflicts: list[dict]
    understanding: dict
    confirmation: str | None


class RoleEdit(ReferenceEvidence):
    """仅提交明确编辑的角色，归属来自本章身份编号。"""
    id: str = Field(min_length=1, max_length=64)
    name: str = Field(min_length=1, max_length=255)
    reason: str = Field(min_length=1, max_length=1000)
    scope: str = Field(min_length=1, max_length=1000)
    traits: list[str] = []


class CounterevidenceReview(BaseModel):
    """仅处理本章预览中选定的反证，不改变上游身份。"""
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    key: str = Field(min_length=1)
    action: Literal['保留原值', '纠正', '补充解释', '重新开放', '暂缓']
    explanation: str = Field(default='', max_length=1000)


class RoleChanges(BaseModel):
    """逐身份核对角色差异，保存时携带预览结果的确认值。"""
    edits: dict[str, list[RoleEdit]]
    reassignment: str | None = Field(None, min_length=1, max_length=64, description="原故事角色编号。edits 指定拆分结果、同身份合并目标或原编号的新归属。")
    project_matches: dict[str, UUID] | None = Field(None, min_length=1, max_length=10,
        description="按身份选择键指定项目身份，或单独按章内角色选择键指定该身份下的项目故事角色。仅保存章节对应。")
    correct_from: UUID | None = Field(None, description="单章改派时明确指定原项目身份。保存时重核新旧目标和本章出处。")
    retain_in_chapter: bool = Field(False, description="阻止所选判断按相同依据入图或追加出处。")
    review: CounterevidenceReview | None = None
    reviews: list[CounterevidenceReview] | None = Field(None, min_length=1, description="逐处反证决定，不能与单项 review 混用。")
    selections: list[str] | None = Field(None, description="核对章内归属时传入预览返回的选择键，空数组仅用于查询。")
    confirmation: str | None = None


class ChapterRelationDecision(BaseModel):
    """按预览时的完整判断组核对，不能只采用其中一条重复依据。"""
    model_config = ConfigDict(extra='forbid', strict=True)
    subject: Literal['relation', 'event', 'cognition', 'statement', 'reception', 'transfer'] = Field(
        'relation', description='关系提交完整依据组。事件及其独立判断提交含参与者和原判的单条完整事件。')
    evidence: list[dict] = Field(min_length=1)
    action: Literal['确认当前判断', '分期保留', '补充适用限制', '纠正理解', '有意留白', '暂缓', '明确排除', '核实不存在并移除']
    reason: str = Field(pattern=r'\S', max_length=1000)


class ChapterOutlineEdit(BaseModel):
    """编辑文字或选用已核验的更新建议。原大纲仅用于校验顺序和依据。"""
    model_config = ConfigDict(extra='forbid', strict=True)
    original: dict
    summary: str = Field(pattern=r'\S')
    items: list[str]
    adopt: list[int] = Field(default_factory=list, description="采用建议的范围。0 为概述，线索从 1 开始。")


class ChapterCreate(ChapterBase):
    structured_script: ScriptDraft | None = None
    project_instance_id: str | None = Field(None, description="打开新建稿时核实的项目实例")
    role_changes: RoleChanges | None = None
    outline_edit: ChapterOutlineEdit | None = None
    relation_decisions: list[ChapterRelationDecision] | None = None
    identity_changes: list[IdentityChange] | None = None
    draft_analysis: DraftAnalysisReceipt | None = None
    request_id: str | None = Field(None, min_length=1, max_length=64)
    id: str = Field(..., description="章节 ID")

    @field_validator("id")
    @classmethod
    def valid_id(cls, value: str) -> str:
        """新建稿的稳定标识须能作为正式章节及权限资源标识。"""
        if not value or len(value) > 64 or any(ch.isspace() for ch in value):
            raise ValueError("无效章节 ID")
        return value


class ChapterUpdate(BaseModel):
    role_changes: RoleChanges | None = None
    outline_edit: ChapterOutlineEdit | None = None
    relation_decisions: list[ChapterRelationDecision] | None = None
    identity_changes: list[IdentityChange] | None = None
    draft_analysis: DraftAnalysisReceipt | None = None
    restore_record_id: int | None = Field(None, gt=0, description="先恢复本章整条保存记录，再应用本次编辑。")
    request_id: str | None = Field(None, min_length=1, max_length=64)
    expected_basis_version: str | None = None
    project_id: str | None = None
    index: int | None = None
    title: str | None = None
    summary: str | None = None
    raw_text: str | None = None
    source_explanations: list[SourceExplanation] | None = None
    source_classifications: list[SourceClassification] | None = None
    source_identities: list[SourceIdentity] | None = None
    condensed_text: str | None = None
    status: ChapterStatus | None = None


class ChapterSave(ChapterUpdate):
    """正式保存必须核对编辑时读取的完整基线，预览仍可省略。"""
    expected_basis_version: str = Field(..., min_length=1)
    source_choice: DeletionChoice | None = None
    script_guidance: list[ScriptGuidance] | None = None
    structured_script: ScriptDraft | None = None
    confirm_script_identities: list[str] | None = Field(None, min_length=1, description="仅确认已采用剧本留存的身份依据键。")
    confirm_script_basis: bool = Field(False, strict=True, description="明确同意本次故事层修改与剧本一并正式保存。")
    undo_fact_task_id: str | None = Field(None, min_length=1, max_length=64,
                                          description="单独撤销最近一次未保存的剧情事实分析，仍待正式保存。")


class ChapterRead(ChapterBase):
    model_config = ConfigDict(from_attributes=True)

    id: str
    draft_instance_id: str | None = Field(None, description="区分同号重建章节的本机暂存范围")
    understanding: dict | None = None
    script_guidance: list[ScriptGuidance] | None = None
    structured_script: AdoptedScript | None = None
    understanding_unsaved: bool = False
    outline_needs_review: bool = Field(False, description="正式章节大纲概述的依据已失效")
    summary_from_outline: bool = Field(False, description="摘要来自正式保存的章节大纲")
    manual_decisions: list[dict] = Field(default_factory=list)

    @field_validator("understanding", mode="before")
    @classmethod
    def public_understanding(cls, value):
        """保存状态独立于内容版本。"""
        return {k: v for k, v in value.items() if k != '_pending'} if value else value

    @field_validator("manual_decisions", mode="before")
    @classmethod
    def normalize_decisions(cls, value):
        """未作人工决定时与历史记录统一返回空列表。"""
        return [] if value is None else value

    @computed_field
    @property
    def basis_version(self) -> str:
        """正式内容、理解与人工决定的完整编辑基线。"""
        basis = chapter_basis_version(self.raw_text, [item.model_dump() for item in self.source_explanations or []],
                                      self.title, self.condensed_text, self.understanding, self.manual_decisions)
        # 旧回执按请求编号查回。新写入还须核实序号、摘要、状态和章节实例。
        # ChapterStatus 是字符串枚举，JSON 直接按原状态值编码。
        fields = [self.draft_instance_id, basis, self.index, self.summary, self.status]
        if self.script_guidance:
            fields.append([row.model_dump() for row in self.script_guidance])
        if self.structured_script:
            fields.append(self.structured_script.model_dump())
        return sha256(json.dumps(fields, ensure_ascii=False).encode()).hexdigest()

    next_canvas_name: str = Field(default="", description="当前预计的下一个画布名称")
    has_shooting_plan: bool | None = Field(None, description="章节详情是否有进行中或已交付的拍摄方案")
    undelivered_count: int | None = Field(None, description="尚未交付的拍摄方案与分镜草稿数")
    canvas_count: int | None = Field(None, description="已交付章节画布数")
    sequence_count: int = Field(0, description="已确认场次数")


class StyleOption(BaseModel):
    """通用下拉选项。"""

    value: str = Field(..., description="选项值")
    label: str = Field(..., description="选项展示文案")


class ProjectStyleOptionsRead(BaseModel):
    """项目风格候选项。"""

    visual_styles: list[StyleOption] = Field(default_factory=list, description="视觉风格可选项")
    styles_by_visual_style: dict[str, list[StyleOption]] = Field(
        default_factory=dict,
        description="按视觉风格分组的视频风格选项",
    )
    default_style_by_visual_style: dict[str, str] = Field(
        default_factory=dict,
        description="各视觉风格默认视频风格",
    )

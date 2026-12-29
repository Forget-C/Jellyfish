"""文件素材相关的 Pydantic Schemas。"""

from __future__ import annotations

from datetime import datetime
from enum import Enum
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.canvas_files import CanvasFileUsageReason


class FileTypeEnum(str, Enum):
    image = "image"
    video = "video"
    audio = "audio"


class FileBase(BaseModel):
    id: str = Field(..., description="文件 ID")
    type: FileTypeEnum = Field(..., description="文件类型")
    name: str = Field(..., description="文件名/标题")
    thumbnail: str = Field("", description="缩略图 URL/路径")
    tags: list[str] = Field(default_factory=list, description="标签")


class FileCreate(BaseModel):
    type: FileTypeEnum
    name: str
    thumbnail: str = ""
    tags: list[str] = Field(default_factory=list)


class FileUsageWrite(BaseModel):
    """写入 file_usages 的关联信息（与 FileItem 一并提交）。"""

    project_id: str = Field(..., description="项目 ID")
    chapter_id: str | None = Field(None, description="章节 ID")

    usage_kind: str = Field(
        ...,
        description="用途：directing_reference / directing_take / generated_video / character_image / asset_image / upload / api 等",
    )
    source_ref: str | None = Field(None, description="幂等键（可选）")


class FileUsageRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    file_id: str
    project_id: str | None
    chapter_id: str | None

    usage_kind: str
    source_ref: str

class FileUpdate(BaseModel):
    """仅允许修改显示名称、标签与使用位置，禁止替换文件内容或对象地址。"""

    model_config = ConfigDict(extra="forbid")
    name: str | None = None
    tags: list[str] | None = None
    usage: FileUsageWrite | None = Field(None, description="若提供则 upsert 一条 file_usages")


class FileRead(FileBase):
    """文件身份保持稳定，缩略图地址在读时生成，不持久化重复 URL。"""

    model_config = ConfigDict(from_attributes=True)
    deleted: bool = False
    size_bytes: int | None = Field(None, exclude_if=lambda value: value is None, description="原件字节数，缺失表示未知")
    generated_at: datetime | None = Field(
        None, exclude_if=lambda value: value is None, description="可核实的完整生成输出登记时间，缺失表示未知",
    )
    usage_status: Literal["unused", "history", "in_use", "unknown"] | None = Field(
        None, exclude_if=lambda value: value is None, description="目录使用状态，未核清时为 unknown",
    )


class FileAssetLocation(BaseModel):
    """可见的资产使用位置。项目为空时属于共享库。"""

    kind: str
    project_id: str | None
    project_name: str | None
    asset_id: str
    asset_name: str
    image_id: int | None = None
    reference_role: str | None = None
    source_image_id: int | None = None
    look_id: str | None = None
    look_name: str | None = None
    look_image_id: str | None = None
    view_angle: str | None = None
    borrowed: bool = False
    borrowed_purpose: str | None = None


class FileCanvasLocation(BaseModel):
    """可读画布中的卡片用途或画布封面。"""

    project_id: str | None
    chapter_id: str | None
    chapter_title: str | None
    canvas_id: str
    canvas_name: str
    card_id: str
    card_name: str
    kind: Literal[CanvasFileUsageReason, "cover"]
    alternative_id: str | None = Field(default=None, exclude_if=lambda value: value is None)
    position_id: str | None = Field(default=None, exclude_if=lambda value: value is None)
    selection_ref: str | None = Field(default=None, exclude=True)


class FileFixedLocation(BaseModel):
    """仍依赖原件的制作记录。项目风格独立于章节和场次。"""

    kind: str
    record_id: str
    project_id: str
    project_name: str
    chapter_id: str | None = None
    chapter_title: str | None = None
    sequence_id: str | None = None
    sequence_title: str | None = None


class FileTaskLocation(BaseModel):
    """同一文件在一项获准查看的任务中的输入或输出，仅反映任务依赖。"""

    task_id: str
    role: Literal["input", "output"]
    state: Literal["queued", "running", "pending", "unknown", "recoverable", "history"]


class FilePlanLocation(BaseModel):
    """本场设计参考位置，未交付给模型。"""
    file_id: str
    project_id: str
    chapter_id: str
    chapter_title: str
    plan_id: str
    plan_name: str
    borrowed: bool = Field(False, exclude_if=lambda v: not v)
    character_id: str | None = Field(None, exclude_if=lambda v: v is None)
    look_id: str | None = Field(None, exclude_if=lambda v: v is None)
    look_image_id: str | None = Field(None, exclude_if=lambda v: v is None)
    order: int | None = Field(None, exclude_if=lambda v: v is None)
    actor_id: str | None = Field(None, exclude_if=lambda v: v is None)
    image_id: int | None = Field(None, exclude_if=lambda v: v is None)
    item_id: str | None = Field(None, exclude_if=lambda v: v is None)
    shot_id: str | None = Field(None, exclude_if=lambda v: v is None)
    participant_id: str | None = Field(None, exclude_if=lambda v: v is None)
    span_id: str | None = Field(None, exclude_if=lambda v: v is None)
    position_id: str | None = Field(None, exclude_if=lambda v: v is None)
    scene_id: str
    object_id: str
    purpose: str


class FileReportImpact(BaseModel):
    """获准复看的验收报告位置。验收卡已移除时从画布归档找回。"""

    report_id: str
    canvas_id: str
    project_id: str | None
    check_card_id: str | None


class FileDetailRead(FileRead):
    """含 file_usages 列表（详情接口）。"""

    model_config = ConfigDict(from_attributes=True)

    read_basis: Literal["tenant_admin", "owner", "project", "task", "asset"] | None = Field(
        None, description="当前主体的一项有效读取依据，不表示可删除或可查看全部用途",
    )
    delete_storage_failed: bool = Field(False, description="未完成的删除遇到存储故障，将自动重试")
    deletion_status: Literal["pending", "deleted"] | None = Field(
        None, description="deleted 布尔值表示不可用。pending 为已受理，deleted 为后台已清理原件",
    )
    canvas_locations: list[FileCanvasLocation] | None = None
    history_eligibility: Literal["retain", "extra_confirmation", "eligible"] = Field(
        "retain", description="历史原件资格预览，不授予删除权限。普通无历史文件仍按原入口核对",
    )
    report_impacts: list[FileReportImpact] = Field(default_factory=list)
    material_notes: dict[str, str] = Field(default_factory=dict, description="按可见画布 ID 列出本原件的人工素材备注")
    task_locations: list[FileTaskLocation] = Field(default_factory=list)
    generation_task_id: str | None = Field(None, description="可回看的项目生成任务 ID")
    projects: dict[str, str] = Field(default_factory=dict, description="可见项目归属，按项目 ID 映射名称")
    deletion_project_id: str | None = Field(None, description="可直接核对删除的唯一归属项目，申请时重新校验")
    batch_revision: str | None = Field(None, description="本人批量清单中该原件的核对版本，批量确认时逐件提交")
    deletion_revision: str | None = Field(None, description="归属或历史影响的核对版本，非空时须随删除申请提交")
    can_request_deletion: bool = Field(False, description="可在全局核对删除。单项目历史原件提交所属项目，多项目须确认全部归属")
    removal_project_ids: list[str] = Field(default_factory=list, description="可申请移除归属的项目，提交时另核使用与保护")
    plan_locations: list[FilePlanLocation] = Field(default_factory=list)
    fixed_locations: list[FileFixedLocation] = Field(default_factory=list)
    unverified_directing_usages: list[int] = Field(default_factory=list, description="未核实的制作登记 ID，保留既有保护")
    asset_locations: list[FileAssetLocation] = Field(default_factory=list)
    visible_usage_count: int = Field(0, description="仅计有权查看的实际位置和用途，不含归属及历史")
    usage_count: int | None = Field(None, description="已核清的实际使用处数，未知或受限时为空")
    usages: list[FileUsageRead] = Field(default_factory=list)
    width: int | None = None
    height: int | None = None


class FilePosition(BaseModel):
    """位置候选携带稳定身份及其所属范围，同名目标可区分。"""

    id: str
    name: str
    project_id: str | None = None
    chapter_id: str | None = None
    index: int | None = None


class FilePositions(BaseModel):
    projects: list[FilePosition]
    chapters: list[FilePosition]
    canvases: list[FilePosition]


class FileProjectResult(BaseModel):
    """已提交的原始操作结果与核实时的当前归属。"""

    changed: bool
    present: bool


class FileBatchManifest(BaseModel):
    """仅绑定核对版本，不能替代逐件确认。"""

    project_id: str | None = Field(None, min_length=1, max_length=64)
    revisions: dict[Annotated[str, Field(min_length=1, max_length=64)],
                    Annotated[str, Field(pattern=r"^[0-9a-f]{64}$")]] = Field(min_length=1)


class FileDeletionAccounting(BaseModel):
    """按对象长度核实变化，无法推算物理磁盘或计费变化。"""

    state: Literal["unknown", "rejected", "pending", "failed", "deleted"]
    estimated_bytes: int | None
    original_bytes: int | None
    thumbnail_bytes: int | None


class FileBatchReceipt(BaseModel):
    accounting: dict[str, FileDeletionAccounting]
    batch_id: str
    older_batch_id: str | None
    results: dict[str, Literal["accepted", "rejected", "unknown"]]

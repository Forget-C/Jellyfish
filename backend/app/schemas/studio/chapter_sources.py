"""章节联动的公开请求与响应。"""

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.studio.files import FilePlanLocation


class DeletionChoice(BaseModel):
    """只接受当前预览内明确选择的事实。"""
    model_config = ConfigDict(extra='forbid')
    token: str = Field(pattern=r'^[a-f0-9]{64}$')
    settings: list[str]


class DeletionImpact(BaseModel):
    """一个实际引用了本章的事实或限定。"""
    id: str
    subject: str
    field: str
    value: str
    scope: str
    effect: str


class PlanTaskLoss(BaseModel):
    id: str
    title: str
    status: str


class PlanLoss(BaseModel):
    """未交付内容与本次解除、仍然共享的位置。"""
    id: str
    chapter_id: str
    name: str
    revision: int
    scenes: int
    designs: list[str]
    objects: int
    looks: int
    editor: str | None
    tasks: list[PlanTaskLoss]
    references: list[FilePlanLocation]
    hidden_references: bool


class PairedCanvasLoss(BaseModel):
    """随方案共同退出的当前画布内容与运行历史。"""
    id: str
    name: str
    revision: int
    cards: list[str]
    extra_shots: list[str]
    files: list[str]
    runs: int
    results: int
    blocked: str | None


class PlanDiscardPreview(BaseModel):
    canvas: PairedCanvasLoss | None = None
    token: str
    plan: PlanLoss


class DeletionPreview(BaseModel):
    """提交时重新核对章稿及受影响的依据组。"""
    token: str
    items: list[DeletionImpact]
    plans: list[PlanLoss] = Field(default_factory=list)
    canvases: list[PairedCanvasLoss] = Field(default_factory=list)
    canvas_plans: dict[str, str] = Field(default_factory=dict)
    shared_files: list[str] = Field(default_factory=list)
    chapter_tasks: list[PlanTaskLoss] = Field(default_factory=list)
    history_count: int = 0
    script_scenes: int = 0


class OutlineMatch(BaseModel):
    """仅返回命中的具体判断，不附带整章转述或全文。"""
    id: str
    index: int
    title: str
    name: str
    revision: int
    sources: dict

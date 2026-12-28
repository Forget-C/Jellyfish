from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING, Any

from sqlalchemy import JSON, Boolean, DateTime, func, ForeignKey, Index, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy.sql.expression import Grouping

from app.core.db import Base
from app.models.base import TimestampMixin
from app.models.types import ChapterStatus, ProjectStyle, ProjectVisualStyle

if TYPE_CHECKING:
    from app.models.studio_assets import Actor, Character, Costume, Prop, Scene


class Project(Base, TimestampMixin):
    """项目表。

    说明：
    - `stats` 使用 JSON 存储聚合统计，便于快速渲染与渐进扩展；如需要强一致统计可后续改为物化/触发器维护。
    """

    __tablename__ = "projects"
    draft_instance_id: Mapped[str | None] = mapped_column(String(32))
    tenant_id: Mapped[str] = mapped_column(String(64))

    id: Mapped[str] = mapped_column(String(64), primary_key=True, comment="项目 ID")
    name: Mapped[str] = mapped_column(String(255), nullable=False, comment="项目名称")
    description: Mapped[str] = mapped_column(Text, nullable=False, default="", comment="项目简介")
    creative_direction: Mapped[str | None] = mapped_column(Text)
    directing_requirements: Mapped[str | None] = mapped_column(Text)
    cinematography_requirements: Mapped[str | None] = mapped_column(Text)
    art_requirements: Mapped[str | None] = mapped_column(Text)
    performance_requirements: Mapped[str | None] = mapped_column(Text)
    sound_requirements: Mapped[str | None] = mapped_column(Text)
    editing_requirements: Mapped[str | None] = mapped_column(Text)
    style: Mapped[ProjectStyle] = mapped_column(String(32), nullable=False, comment="题材/风格")
    visual_style: Mapped[ProjectVisualStyle] = mapped_column(
        String(16),
        nullable=False,
        default=ProjectVisualStyle.live_action,
        comment="画面表现形式（真人/动漫等）",
    )
    cover_file_id: Mapped[str | None] = mapped_column(
        ForeignKey("files.id", name="fk_projects_cover_file", ondelete="SET NULL"),
        nullable=True,
    )
    seed: Mapped[int] = mapped_column(Integer, nullable=False, default=0, comment="随机种子")
    unify_style: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True, comment="是否统一风格（跨章节）")
    progress: Mapped[int] = mapped_column(Integer, nullable=False, default=0, comment="进度百分比（0-100）")
    default_video_ratio: Mapped[str | None] = mapped_column(
        String(16),
        nullable=True,
        default=None,
        comment="项目保存的默认视频比例（可为空）",
    )
    role_casting: Mapped[dict | None] = mapped_column(JSON)
    stats: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict, comment="聚合统计（JSON）")

    chapters: Mapped[list["Chapter"]] = relationship(
        back_populates="project",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    characters: Mapped[list["Character"]] = relationship(
        back_populates="project",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="Character.id",
    )
    actor_links: Mapped[list["ProjectActorLink"]] = relationship(
        back_populates="project",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="ProjectActorLink.id",
    )
    scene_links: Mapped[list["ProjectSceneLink"]] = relationship(
        back_populates="project",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="ProjectSceneLink.id",
    )
    prop_links: Mapped[list["ProjectPropLink"]] = relationship(
        back_populates="project",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="ProjectPropLink.id",
    )
    costume_links: Mapped[list["ProjectCostumeLink"]] = relationship(
        back_populates="project",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="ProjectCostumeLink.id",
    )

    __table_args__ = (
        Index("ix_projects_updated_at", "updated_at"),
        Index("ix_projects_style", "style"),
        Index("ix_projects_visual_style", "visual_style"),
    )


class Chapter(Base, TimestampMixin):
    """章节表。

    约束：
    - `project_id + index` 唯一，保证一个项目内集数序号不重复。
    """

    __tablename__ = "chapters"
    draft_instance_id: Mapped[str | None] = mapped_column(String(32))

    id: Mapped[str] = mapped_column(String(64), primary_key=True, comment="章节 ID")
    project_id: Mapped[str] = mapped_column(
        String(64),
        ForeignKey("projects.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
        comment="所属项目 ID",
    )
    index: Mapped[int] = mapped_column(Integer, nullable=False, comment="章节序号（项目内唯一）")
    title: Mapped[str] = mapped_column(String(255), nullable=False, comment="章节标题")
    summary: Mapped[str] = mapped_column(Text, nullable=False, default="", comment="章节摘要")
    raw_text: Mapped[str] = mapped_column(Text, nullable=False, default="", comment="章节原文（未清洗/可较长）")
    canvas_serial: Mapped[int] = mapped_column(Integer, nullable=False, server_default="0")

    @property
    def next_canvas_name(self) -> str:
        """显示预计名称，首次持久化时在章节锁内重新计算。"""
        suffix = f" · 画布 {(self.canvas_serial or 0) + 1:02d}"
        return self.title[:255 - len(suffix)] + suffix

    def allocate_canvas_name(self) -> str:
        """调用方已锁定当前章节，手工命名的方案同样占用序号。"""
        name = self.next_canvas_name
        self.canvas_serial = (self.canvas_serial or 0) + 1
        return name

    script_guidance: Mapped[list | None] = mapped_column(JSON)
    structured_script: Mapped[dict | None] = mapped_column(JSON)
    understanding: Mapped[dict | None] = mapped_column(JSON)

    @property
    def understanding_unsaved(self):
        """自动理解尚未被正式保存。"""
        return bool((self.understanding or {}).get('_pending'))

    @property
    def _formal_outline(self) -> dict:
        """待保存的自动分析不改变正式摘要来源。"""
        state = self.understanding or {}
        if pending := state.get('_pending'):
            state = (pending.get('original') or {}) if isinstance(pending, dict) else {}
        return state.get('outline') or {}

    @property
    def summary_from_outline(self) -> bool:
        outline = self._formal_outline
        return bool(outline and not outline.get('needs_review'))

    @property
    def outline_needs_review(self) -> bool:
        return bool(self._formal_outline.get('needs_review'))

    @property
    def source_classifications(self):
        """向编辑器公开分类，其他理解内容由各自的业务入口维护。"""
        return (self.understanding or {}).get("classifications", [])

    @property
    def source_identities(self):
        """本章人工建立的故事身份，与制作对象独立。"""
        return (self.understanding or {}).get("identities", [])

    manual_decisions: Mapped[list[dict] | None] = mapped_column(JSON)
    source_explanations: Mapped[list[dict] | None] = mapped_column(JSON, nullable=True)
    condensed_text: Mapped[str] = mapped_column(Text, nullable=False, default="", comment="由模型精简后的原文（用于抽取/提示词）")
    status: Mapped[ChapterStatus] = mapped_column(
        String(32),
        nullable=False,
        default=ChapterStatus.draft,
        comment="章节状态",
    )

    project: Mapped["Project"] = relationship(back_populates="chapters")

    __table_args__ = (
        UniqueConstraint("project_id", "index", name="uq_chapters_project_index"),
        Index("ix_chapters_updated_at", "updated_at"),
        Index("ix_chapters_status", "status"),
        Index("ix_chapters_project_title", "project_id", "title"),
    )


class ProjectActorLink(Base, TimestampMixin):
    """项目/章节 -> 演员关联。"""

    __tablename__ = "project_actor_links"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True, comment="关联行 ID")
    project_id: Mapped[str] = mapped_column(
        String(64),
        ForeignKey("projects.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
        comment="项目 ID",
    )
    chapter_id: Mapped[str | None] = mapped_column(
        String(64),
        ForeignKey("chapters.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
        comment="章节 ID",
    )
    actor_id: Mapped[str] = mapped_column(
        String(64),
        ForeignKey("actors.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
        comment="演员 ID",
    )

    project: Mapped["Project"] = relationship(back_populates="actor_links")
    actor: Mapped["Actor"] = relationship()

    __table_args__ = (
        UniqueConstraint("actor_id", "project_id", "chapter_id", name="uq_project_actor_links_actor_scope"),
    )


class ProjectSceneLink(Base, TimestampMixin):
    """项目/章节 -> 场景关联。"""

    __tablename__ = "project_scene_links"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True, comment="关联行 ID")
    project_id: Mapped[str] = mapped_column(String(64), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True, comment="项目 ID")
    chapter_id: Mapped[str | None] = mapped_column(String(64), ForeignKey("chapters.id", ondelete="SET NULL"), nullable=True, index=True, comment="章节 ID")
    scene_id: Mapped[str] = mapped_column(String(64), ForeignKey("scenes.id", ondelete="CASCADE"), nullable=False, index=True, comment="场景 ID")

    project: Mapped["Project"] = relationship(back_populates="scene_links")
    scene: Mapped["Scene"] = relationship()

    __table_args__ = (
        UniqueConstraint("scene_id", "project_id", "chapter_id", name="uq_project_scene_links_scene_scope"),
    )


class ProjectPropLink(Base, TimestampMixin):
    """项目/章节 -> 道具关联。"""

    __tablename__ = "project_prop_links"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True, comment="关联行 ID")
    project_id: Mapped[str] = mapped_column(String(64), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True, comment="项目 ID")
    chapter_id: Mapped[str | None] = mapped_column(String(64), ForeignKey("chapters.id", ondelete="SET NULL"), nullable=True, index=True, comment="章节 ID")
    prop_id: Mapped[str] = mapped_column(String(64), ForeignKey("props.id", ondelete="CASCADE"), nullable=False, index=True, comment="道具 ID")

    project: Mapped["Project"] = relationship(back_populates="prop_links")
    prop: Mapped["Prop"] = relationship()

    __table_args__ = (
        UniqueConstraint("prop_id", "project_id", "chapter_id", name="uq_project_prop_links_prop_scope"),
    )


class ProjectCostumeLink(Base, TimestampMixin):
    """项目/章节 -> 服装关联。"""

    __tablename__ = "project_costume_links"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True, comment="关联行 ID")
    project_id: Mapped[str] = mapped_column(String(64), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True, comment="项目 ID")
    chapter_id: Mapped[str | None] = mapped_column(String(64), ForeignKey("chapters.id", ondelete="SET NULL"), nullable=True, index=True, comment="章节 ID")
    costume_id: Mapped[str] = mapped_column(String(64), ForeignKey("costumes.id", ondelete="CASCADE"), nullable=False, index=True, comment="服装 ID")

    project: Mapped["Project"] = relationship(back_populates="costume_links")
    costume: Mapped["Costume"] = relationship()

    __table_args__ = (
        UniqueConstraint("costume_id", "project_id", "chapter_id", name="uq_project_costume_links_costume_scope"),
    )


__all__ = [
    "Project",
    "Chapter",
    "ProjectActorLink",
    "ProjectSceneLink",
    "ProjectPropLink",
    "ProjectCostumeLink",
]


class ChapterHistory(Base, TimestampMixin):
    """只追加的章节正式内容，按自增序号区分同秒保存。"""
    __tablename__ = "chapter_history"
    __table_args__ = {"sqlite_autoincrement": True}

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    chapter_id: Mapped[str] = mapped_column(String(64), ForeignKey("chapters.id", ondelete="CASCADE"), index=True)
    content: Mapped[dict] = mapped_column(JSON)


class ChapterSaveReceipt(Base, TimestampMixin):
    """与正式保存及归档一起提交的原始响应。"""
    __tablename__ = 'chapter_save_receipts'
    tenant_id: Mapped[str] = mapped_column(String(64))
    initiator_user_id: Mapped[str | None] = mapped_column(String(64))

    __table_args__ = (UniqueConstraint("tenant_id", "request_id", name="uq_chapter_save_request"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    request_id: Mapped[str] = mapped_column(String(64))
    chapter_id: Mapped[str] = mapped_column(String(64), ForeignKey('chapters.id', ondelete='CASCADE'))
    fingerprint: Mapped[str] = mapped_column(String(64))
    result: Mapped[dict] = mapped_column(JSON)


class PlanDeliveryReceipt(Base):
    """只核实原交付结果，不参与当前画布及制作归属的恢复。"""
    __tablename__ = "plan_delivery_receipts"
    __table_args__ = (UniqueConstraint("tenant_id", "request_id", name="uq_plan_delivery_request"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    tenant_id: Mapped[str] = mapped_column(String(64))
    initiator_user_id: Mapped[str] = mapped_column(String(64))
    request_id: Mapped[str] = mapped_column(String(36))
    chapter_id: Mapped[str] = mapped_column(String(64), ForeignKey("chapters.id", ondelete="CASCADE"))
    fingerprint: Mapped[str] = mapped_column(String(64))
    result: Mapped[dict] = mapped_column(JSON)


class ShootingPlan(Base):
    """按章标识一次新建。保留初始名称以核对改名后的创建重放。"""
    __tablename__ = "shooting_plans"

    # 与 MySQL 对 now() 的反射结果一致，避免迁移检查重复生成默认值变更。
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=Grouping(func.now()))
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=Grouping(func.now()), onupdate=func.now(),
    )

    chapter_id: Mapped[str] = mapped_column(String(64), ForeignKey("chapters.id", ondelete="CASCADE"), primary_key=True)
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    editor: Mapped[dict | None] = mapped_column(JSON)
    delivery_snapshot: Mapped[dict | None] = mapped_column(JSON)

    @property
    def first_delivery(self) -> dict | None:
        """只向列表和详情公开定位回执，不重复发送首交全稿。"""
        return self.delivery_snapshot and self.delivery_snapshot["receipt"]

    initial_name: Mapped[str] = mapped_column(String(128))
    name: Mapped[str] = mapped_column(String(128))
    revision: Mapped[int] = mapped_column(Integer)
    basis_version: Mapped[str] = mapped_column(String(64))
    structured_script: Mapped[dict] = mapped_column(JSON)
    requirements: Mapped[dict | None] = mapped_column(JSON)
    shared_looks: Mapped[list[dict] | None] = mapped_column(JSON)
    object_designs: Mapped[list[dict] | None] = mapped_column(JSON)
    arrangements: Mapped[dict | None] = mapped_column(JSON)
    manual_objects: Mapped[list[dict] | None] = mapped_column(JSON)
    design_data: Mapped[dict | None] = mapped_column("direction", JSON)

    @property
    def direction(self) -> dict | None:
        """采用时的依据仅供服务端复查，不进入编辑、授权或候选内容。"""
        if self.design_data is None:
            return None
        return {key: value for key, value in self.design_data.items() if not key.startswith("_")} or None

    @property
    def shots(self) -> list[dict]:
        """只读有序镜头，导演决定单独维护。"""
        return (self.design_data or {}).get("_shots", [])

    @property
    def object_reviews(self) -> list[dict]:
        """补查核对记录不随导演决定外发。"""
        return (self.design_data or {}).get("_object_reviews", [])

    selected_scenes: Mapped[list[str] | None] = mapped_column("shooting_order", JSON)

    @property
    def shooting_order(self) -> list[str]:
        """旧方案或尚未指定范围时，按所存剧本的原场序纳入所有有效场次。"""
        if self.selected_scenes is None:
            return [scene["id"] for scene in self.structured_script["scenes"]]
        return self.selected_scenes

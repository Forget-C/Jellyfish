from __future__ import annotations

from sqlalchemy import Boolean, Computed, case, func, literal, JSON, ForeignKey, Index, Integer, String, Text, UniqueConstraint
from sqlalchemy.ext.hybrid import hybrid_property
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.db import Base
from app.models.base import TimestampMixin
from app.models.types import ProjectStyle, ProjectVisualStyle


def needs_detail_confirmation(origin: str | None, details_editable: bool) -> bool:
    """新建草稿尚未填入来源默认值，图片来源资产须先确认资料。"""
    return bool(origin and origin != "created" and not details_editable)


class StructuredAssetMixin:
    """从分类设定派生描述，保证摘要、搜索和生成读取相同的资产事实。"""

    project_id: Mapped[str | None] = mapped_column(
        String(64), ForeignKey("projects.id", ondelete="CASCADE"), nullable=True, index=True,
        comment="所属项目；空值表示共享资产",
    )

    # MySQL 的 CASCADE 外键不支持参与 STORED 计算列，使用 VIRTUAL 范围键。
    name_scope: Mapped[str] = mapped_column(
        String(64), Computed("coalesce(project_id, '')", persisted=False),
    )

    origin: Mapped[str] = mapped_column(String(16), nullable=False, default="created", server_default="created")
    details_editable: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default="0")
    source_kind: Mapped[str | None] = mapped_column(String(16), nullable=True)
    source_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    source_request_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)

    references: Mapped[list[dict]] = mapped_column(JSON, nullable=False, default=list)
    library_copy_id: Mapped[str | None] = mapped_column(String(64), nullable=True)

    supplementary_info: Mapped[str] = mapped_column(Text, nullable=False, default="", comment="补充信息")

    @hybrid_property
    def description(self) -> str:
        """按固定顺序整理已确认字段，不补全未知信息或截断用户要求。"""
        parts = []
        for field, label in self.description_fields:
            value = (getattr(self, field, None) or "").strip()
            if value and value != "不适用":
                parts.append(f"{label}：{value}")
        supplement = (self.supplementary_info or "").strip()
        if supplement:
            parts.append(supplement)
        return "\n".join(parts)

    @description.expression
    def description(cls):  # pylint: disable=no-self-argument
        """提供可用于数据库搜索的同源描述表达式，避免维护另一份文本列。"""
        result = literal("")
        for field, label in cls.description_fields:
            value = func.trim(func.coalesce(getattr(cls, field), ""))
            result = result + case((value.not_in(["", "不适用"]), literal(label + "：") + value + "\n"), else_="")
        return func.trim(result + func.coalesce(cls.supplementary_info, ""))


class Scene(StructuredAssetMixin, Base, TimestampMixin):
    """场景表。"""

    __tablename__ = "scenes"
    tenant_id: Mapped[str] = mapped_column(String(64))

    id: Mapped[str] = mapped_column(String(64), primary_key=True, comment="ID")
    name: Mapped[str] = mapped_column(String(255), nullable=False, comment="名称")
    description_fields = (('scene_type', '场所类型'), ('spatial_layout', '空间布局'), ('environment_features', '环境特征'), ('materials', '主要材质'), ('color_palette', '色彩'))
    scene_type: Mapped[str | None] = mapped_column(Text, nullable=True, comment="场所类型")
    spatial_layout: Mapped[str | None] = mapped_column(Text, nullable=True, comment="空间布局")
    environment_features: Mapped[str | None] = mapped_column(Text, nullable=True, comment="环境特征")
    materials: Mapped[str | None] = mapped_column(Text, nullable=True, comment="主要材质")
    color_palette: Mapped[str | None] = mapped_column(Text, nullable=True, comment="色彩")
    style: Mapped[ProjectStyle | None] = mapped_column(String(32), nullable=True, comment="题材/风格")
    view_count: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=1,
        comment="计划为该场景生成的视角图片数量（不含分镜帧）",
    )
    tags: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list, comment="标签")
    prompt_template_id: Mapped[str | None] = mapped_column(
        String(64),
        ForeignKey("prompt_templates.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
        comment="提示词模板 ID",
    )
    visual_style: Mapped[ProjectVisualStyle | None] = mapped_column(
        String(16),
        nullable=True,
        comment="画面表现形式（现实/动漫等）",
    )

    prompt_template: Mapped["PromptTemplate | None"] = relationship()
    images: Mapped[list["SceneImage"]] = relationship(
        back_populates="scene",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="SceneImage.id",
    )

    __table_args__ = (
        Index("ix_scenes_name", "name"),
        UniqueConstraint("tenant_id", "name_scope", "name", name="uq_scenes_scope_name"),
    )


class Prop(StructuredAssetMixin, Base, TimestampMixin):
    """道具档案。"""

    __tablename__ = "props"
    tenant_id: Mapped[str] = mapped_column(String(64))

    id: Mapped[str] = mapped_column(String(64), primary_key=True, comment="ID")
    name: Mapped[str] = mapped_column(String(255), nullable=False, comment="名称")
    description_fields = (('prop_type', '道具类型'), ('shape', '外形结构'), ('size_description', '尺寸或相对尺度'), ('materials', '材质'), ('colors', '颜色'))
    prop_type: Mapped[str | None] = mapped_column(Text, nullable=True, comment="道具类型")
    shape: Mapped[str | None] = mapped_column(Text, nullable=True, comment="外形结构")
    size_description: Mapped[str | None] = mapped_column(Text, nullable=True, comment="尺寸或相对尺度")
    materials: Mapped[str | None] = mapped_column(Text, nullable=True, comment="材质")
    colors: Mapped[str | None] = mapped_column(Text, nullable=True, comment="颜色")
    style: Mapped[ProjectStyle | None] = mapped_column(String(32), nullable=True, comment="题材/风格")
    view_count: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=1,
        comment="计划为该道具生成的视角图片数量（不含分镜帧）",
    )
    tags: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list, comment="标签")
    prompt_template_id: Mapped[str | None] = mapped_column(
        String(64),
        ForeignKey("prompt_templates.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
        comment="提示词模板 ID",
    )
    visual_style: Mapped[ProjectVisualStyle | None] = mapped_column(
        String(16),
        nullable=True,
        comment="画面表现形式（现实/动漫等）",
    )

    prompt_template: Mapped["PromptTemplate | None"] = relationship()
    images: Mapped[list["PropImage"]] = relationship(
        back_populates="prop",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="PropImage.id",
    )

    __table_args__ = (
        Index("ix_props_name", "name"),
        UniqueConstraint("tenant_id", "name_scope", "name", name="uq_props_scope_name"),
    )


class Costume(StructuredAssetMixin, Base, TimestampMixin):
    """服装档案。"""

    __tablename__ = "costumes"
    tenant_id: Mapped[str] = mapped_column(String(64))

    id: Mapped[str] = mapped_column(String(64), primary_key=True, comment="ID")
    name: Mapped[str] = mapped_column(String(255), nullable=False, comment="名称")
    description_fields = (('costume_type', '服装类型'), ('structure', '款式层次'), ('materials', '材质'), ('colors', '颜色'), ('patterns_accessories', '纹样与附属配饰'))
    costume_type: Mapped[str | None] = mapped_column(Text, nullable=True, comment="服装类型")
    structure: Mapped[str | None] = mapped_column(Text, nullable=True, comment="款式层次")
    materials: Mapped[str | None] = mapped_column(Text, nullable=True, comment="材质")
    colors: Mapped[str | None] = mapped_column(Text, nullable=True, comment="颜色")
    patterns_accessories: Mapped[str | None] = mapped_column(Text, nullable=True, comment="纹样与附属配饰")
    style: Mapped[ProjectStyle | None] = mapped_column(String(32), nullable=True, comment="题材/风格")
    view_count: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=1,
        comment="计划为该服装生成的视角图片数量（不含分镜帧）",
    )
    tags: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list, comment="标签")
    prompt_template_id: Mapped[str | None] = mapped_column(
        String(64),
        ForeignKey("prompt_templates.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
        comment="提示词模板 ID",
    )
    visual_style: Mapped[ProjectVisualStyle | None] = mapped_column(
        String(16),
        nullable=True,
        comment="画面表现形式（现实/动漫等）",
    )

    prompt_template: Mapped["PromptTemplate | None"] = relationship()
    images: Mapped[list["CostumeImage"]] = relationship(
        back_populates="costume",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="CostumeImage.id",
    )

    __table_args__ = (
        Index("ix_costumes_name", "name"),
        UniqueConstraint("tenant_id", "name_scope", "name", name="uq_costumes_scope_name"),
    )


class Actor(StructuredAssetMixin, Base, TimestampMixin):
    """演员表（与角色区分）。

    说明：
    - 使用 ActorImage（旧） 的字段集合，作为“演员形象/立绘资产”的主表。
    - project_id 表达直接归属；库中演员通过独立导入成为项目副本。
    """

    __tablename__ = "actors"
    # 仅租户资产库按名称唯一。项目演员按 ID 选择，允许同名独立副本。
    name_scope: Mapped[str | None] = mapped_column(
        String(64), Computed("CASE WHEN project_id IS NULL THEN '' END", persisted=False),
    )
    derived_from_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    tenant_id: Mapped[str] = mapped_column(String(64))

    @hybrid_property
    def source_character_id(self) -> str | None:
        """从统一的来源字段读取入库角色的身份。"""
        if self.origin == "project" and self.source_kind == "character":
            return self.source_id
        return None

    @source_character_id.expression
    def source_character_id(cls):  # pylint: disable=no-self-argument
        return case(((cls.origin == "project") & (cls.source_kind == "character"), cls.source_id))

    id: Mapped[str] = mapped_column(String(64), primary_key=True, comment="ID")
    name: Mapped[str] = mapped_column(String(255), nullable=False, comment="名称")
    description_fields = (('age_appearance', '外观年龄'), ('gender', '性别设定'), ('build', '体型'), ('facial_features', '五官特征'), ('skin_tone', '肤色'), ('hair', '发型发色'))
    age_appearance: Mapped[str | None] = mapped_column(Text, nullable=True, comment="外观年龄")
    gender: Mapped[str | None] = mapped_column(Text, nullable=True, comment="性别设定")
    build: Mapped[str | None] = mapped_column(Text, nullable=True, comment="体型")
    facial_features: Mapped[str | None] = mapped_column(Text, nullable=True, comment="五官特征")
    skin_tone: Mapped[str | None] = mapped_column(Text, nullable=True, comment="肤色")
    hair: Mapped[str | None] = mapped_column(Text, nullable=True, comment="发型发色")
    style: Mapped[ProjectStyle | None] = mapped_column(String(32), nullable=True, comment="题材/风格")
    view_count: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=1,
        comment="计划为该演员形象生成的视角图片数量（不含分镜帧）",
    )
    tags: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list, comment="标签")
    prompt_template_id: Mapped[str | None] = mapped_column(
        String(64),
        ForeignKey("prompt_templates.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
        comment="提示词模板 ID",
    )
    visual_style: Mapped[ProjectVisualStyle | None] = mapped_column(
        String(16),
        nullable=True,
        comment="画面表现形式（现实/动漫等）",
    )

    prompt_template: Mapped["PromptTemplate | None"] = relationship()
    images: Mapped[list["ActorImage"]] = relationship(
        back_populates="actor",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="ActorImage.id",
    )

    __table_args__ = (
        Index("ix_actors_name", "name"),
        UniqueConstraint("tenant_id", "name_scope", "name", name="uq_actors_scope_name"),
    )


class Character(Base, TimestampMixin):
    """角色表（归属项目）。

    角色保留自身设定，主体、服装和道具均通过明确图片参考表达。
    """

    __tablename__ = "characters"

    default_actor_id: Mapped[str | None] = mapped_column(
        String(64), ForeignKey("actors.id", ondelete="RESTRICT", name="fk_character_default_actor"), index=True,
    )

    details_editable: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default="0")

    origin: Mapped[str] = mapped_column(String(16), nullable=False, default="created", server_default="created")
    source_kind: Mapped[str | None] = mapped_column(String(16), nullable=True)
    source_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    source_request_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)

    references: Mapped[list[dict]] = mapped_column(JSON, nullable=False, default=list)
    library_copy_id: Mapped[str | None] = mapped_column(String(64), nullable=True)

    id: Mapped[str] = mapped_column(String(64), primary_key=True, comment="角色 ID")
    project_id: Mapped[str] = mapped_column(
        String(64),
        ForeignKey("projects.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
        comment="所属项目 ID",
    )
    name: Mapped[str] = mapped_column(String(255), nullable=False, comment="角色名称")
    description: Mapped[str] = mapped_column(Text, nullable=False, default="", comment="角色描述")
    style: Mapped[ProjectStyle | None] = mapped_column(String(32), nullable=True, comment="题材/风格")
    visual_style: Mapped[ProjectVisualStyle | None] = mapped_column(
        String(16),
        nullable=True,
        comment="画面表现形式（现实/动漫等）",
    )
    project: Mapped["Project"] = relationship(back_populates="characters")
    images: Mapped[list["CharacterImage"]] = relationship(
        back_populates="character",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="CharacterImage.id",
    )

    __table_args__ = (
        Index("ix_characters_name", "name"),
        UniqueConstraint("project_id", "name", name="uq_characters_project_name"),
    )


__all__ = [
    "Scene",
    "Prop",
    "Costume",
    "Actor",
    "Character",
]


class PersonReceipt(Base):
    """人物操作的提交凭据，保留到目标移除之后，不保存档案内容。"""

    __tablename__ = "person_receipts"

    __table_args__ = (UniqueConstraint("tenant_id", "request_id", name="uq_person_request"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    tenant_id: Mapped[str] = mapped_column(String(64))
    request_id: Mapped[str] = mapped_column(String(96))
    fingerprint: Mapped[str] = mapped_column(String(64))
    member_id: Mapped[int | None] = mapped_column(Integer)

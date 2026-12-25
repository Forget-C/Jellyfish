"""制作角色定妆照。图片选择只在所属套内生效。"""
from sqlalchemy import JSON, ForeignKey, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base


class CharacterLook(Base):
    """同一角色的建套重试以请求标识去重。"""

    __tablename__ = "character_looks"
    __table_args__ = (UniqueConstraint("character_id", "request_id"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    character_id: Mapped[str] = mapped_column(ForeignKey("characters.id"))
    name: Mapped[str] = mapped_column(String(255))
    description: Mapped[str | None] = mapped_column(Text)
    hair_makeup: Mapped[str | None] = mapped_column(Text)
    costume: Mapped[str | None] = mapped_column(Text)
    props: Mapped[str | None] = mapped_column(Text)
    requirements: Mapped[str | None] = mapped_column(Text)
    references: Mapped[list[dict] | None] = mapped_column(JSON(none_as_null=True))
    derived_from: Mapped[dict | None] = mapped_column(JSON(none_as_null=True))
    request_id: Mapped[str] = mapped_column(String(36))
    preferred: Mapped[bool] = mapped_column(default=False, server_default="0")
    awaiting_first_image: Mapped[bool] = mapped_column(default=False, server_default="0")
    fingerprint: Mapped[str] = mapped_column(String(64))


class CharacterLookImage(Base):
    """成员、文件和来源分别保留身份。"""

    __tablename__ = "character_look_images"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    look_id: Mapped[str] = mapped_column(ForeignKey("character_looks.id"), index=True)
    file_id: Mapped[str] = mapped_column(ForeignKey("files.id"), index=True)
    source: Mapped[str] = mapped_column(String(32))
    view_angle: Mapped[str] = mapped_column(String(32))
    is_primary: Mapped[bool]
    is_view_default: Mapped[bool]
    # 仅作历史追溯，不能用此记录读取当前演员资料。
    actual_actor: Mapped[dict[str, str] | None] = mapped_column(JSON(none_as_null=True))
    # 图片和实际演员一经记录即固定，保留决定仅对该成员与已核对的默认演员有效。
    retained_actor_ids: Mapped[list[str] | None] = mapped_column(JSON(none_as_null=True))


class BorrowedLookImage(Base):
    """角色只依赖具体成员及原件，未获得套别或编辑权。"""

    __tablename__ = "borrowed_look_images"

    character_id: Mapped[str] = mapped_column(ForeignKey("characters.id"), primary_key=True)
    image_id: Mapped[str] = mapped_column(ForeignKey("character_look_images.id"), primary_key=True, index=True)
    file_id: Mapped[str] = mapped_column(ForeignKey("files.id"), index=True)
    purpose: Mapped[str] = mapped_column(String(255))
    borrowed_source_name: Mapped[str | None] = mapped_column(String(255))
    borrowed_look_name: Mapped[str | None] = mapped_column(String(255))

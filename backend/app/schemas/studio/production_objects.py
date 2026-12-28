"""制作对象的来源和剧本位置。参与方式按位置覆盖，动作沿用剧本快照。"""
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from app.core.contracts.asset_prompts import LookActorRead

ProductionMode = Literal["present", "voice", "hidden", "media", "memory", "imagined", "reflection"]


class ManualObject(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    id: UUID
    name: str = Field(min_length=1, max_length=128)
    scene_id: str = Field(pattern=r"\S")
    mode: ProductionMode


class SharedLook(BaseModel, extra="forbid", str_strip_whitespace=True):
    """形象只属于本方案的一个制作对象，可供多场共同引用。"""
    id: UUID
    object_id: str
    name: str = Field(min_length=1, max_length=128)
    description: str = Field(min_length=1, max_length=2000)


class ParticipantArrangement(BaseModel):
    """位置、状态、媒介物件与参与方式仅限本次，单独制作适用于同一场内参与者的全部出现。"""
    model_config = ConfigDict(extra="forbid")
    scene_id: str
    participant_id: str
    item_id: str | None = None
    position: str = Field(max_length=128, description="留空沿用剧本位置")
    state: str = Field(max_length=500)
    separate: bool
    modes: list[ProductionMode] | None = Field(None, description="未指定时沿用剧本参与方式")
    look_id: UUID | None = None
    separate_medium: bool = False


class SceneCharacter(BaseModel, extra="forbid"):
    """从一次有效出镜定位本场参与者，沿用到该参与者的所有动作。"""
    scene_id: str = Field(min_length=1)
    participant_id: str = Field(min_length=1)
    item_id: str | None = None
    character_id: str = Field(pattern=r"\S", max_length=64)


class FixedActorPhoto(BaseModel, extra="forbid", str_strip_whitespace=True):
    borrowed: bool = Field(False, strict=True, exclude_if=lambda v: not v, description="仅借用库演员的档案照，不引入演员")
    actor_id: str = Field(min_length=1, max_length=64)
    image_id: int = Field(gt=0, strict=True, le=2147483647)
    file_id: str = Field(min_length=1, max_length=64)
    purpose: str = Field(min_length=1, max_length=128)


class ActionPosition(BaseModel, extra="forbid"):
    """图片选择须定位到具体动作，不能只指定场内参与者。"""
    scene_id: str
    participant_id: str
    item_id: str


class ActorPhotoChoice(ActionPosition):
    photo: FixedActorPhoto | None = Field(description="仅解除本次出镜时明确传 null")


class FixedLookPhoto(BaseModel, extra="forbid", str_strip_whitespace=True):
    """一处明确选用一张套内图片，顺序独立于套内展示顺序。"""
    borrowed: bool = Field(False, strict=True, exclude_if=lambda v: not v, description="仅借用同项目另一角色的成员，不带入套别")
    character_id: str = Field(min_length=1, max_length=64)
    look_id: str = Field(min_length=1, max_length=36)
    look_image_id: str = Field(min_length=1, max_length=36)
    file_id: str = Field(min_length=1, max_length=64)
    purpose: str = Field(min_length=1, max_length=128)
    order: int = Field(strict=True, ge=1, le=2147483647)


class LookRetention(BaseModel, extra="forbid"):
    """仅确认本次选图与此处有效选角之间的已知差异。"""
    actual_actor_id: str = Field(min_length=1, max_length=64)
    cast_actor_id: str = Field(min_length=1, max_length=64)


class LookImportSource(BaseModel):
    """仅记录带入时的出处，实际用图仍逐处核验。"""
    name: str
    character_id: str
    look_id: str
    look_image_id: str


class SharedLookRead(SharedLook):
    imported_from: LookImportSource | None = Field(None, exclude_if=lambda v: v is None)


class BringLook(SharedLook):
    """与选图一并提交核对结果，创建和复用不可互换。"""
    create: bool = Field(strict=True)
    source_name: str
    source_description: str | None


class PhotoUpdatePosition(ActionPosition, str_strip_whitespace=True):
    purpose: str = Field(min_length=1, max_length=128)
    order: int = Field(strict=True, ge=1, le=2147483647)
    retain: LookRetention | None = None


class PhotoUpdate(BaseModel, extra="forbid"):
    """同一制作对象逐处采用同一张图。仅替换固定参考，不改变形象或选角。"""
    object_id: str
    source_name: str
    additional: list[PhotoUpdatePosition]


class LookPhotoChoice(ActionPosition):
    update: PhotoUpdate | None = None
    bring: BringLook | None = None
    photo: FixedLookPhoto | None
    no_look_photo: bool = Field(False, strict=True, description="仅与空图片一起提交，明确本次不用定妆照")
    retain: LookRetention | None = None


class LocalCastRead(BaseModel):
    """本层决定存在且演员为空表示明确暂不选角，失效或待核对时不得沿用上级。"""
    character_id: str
    character_name: str
    actor_id: str | None
    actor_name: str | None
    status: Literal["valid", "unavailable", "review"]


class ProductionUse(BaseModel):
    look_angle: str | None = Field(None, exclude_if=lambda v: v is None)
    scene_cast: LocalCastRead | None = Field(None, exclude_if=lambda v: v is None)
    action_cast: LocalCastRead | None = Field(None, exclude_if=lambda v: v is None)
    look_photo: FixedLookPhoto | None = Field(None, exclude_if=lambda v: v is None)
    look_actor: LookActorRead | None = Field(None, exclude_if=lambda v: v is None)
    look_retained: bool = Field(False, exclude_if=lambda v: not v)
    look_photo_name: str | None = Field(None, exclude_if=lambda v: v is None)
    no_look_photo: bool = Field(False, exclude_if=lambda v: not v, description="本次明确不用定妆照，独立于档案照")
    look_photo_unavailable: bool = Field(False, exclude_if=lambda v: not v)
    actor_photo: FixedActorPhoto | None = Field(None, exclude_if=lambda v: v is None)
    photo_unavailable: bool = Field(False, exclude_if=lambda v: not v)
    character_id: str | None = None
    character_name: str | None = Field(None, description="选用时的项目制作角色名称")
    from_project_default: bool = Field(False, exclude_if=lambda v: not v)
    review_reason: Literal["appearance", "independent"] | None = None
    position: str = ""
    state: str = ""
    modes: list[ProductionMode] | None = Field(None, description="未指定时沿用剧本参与方式")
    look_id: UUID | None = None
    separate_medium: bool = False
    medium_id: str | None = None
    separate: bool = False
    scene_id: str
    item_id: str | None = None
    participant_id: str | None = None
    manual_mode: ProductionMode | None = None


class ProductionObject(BaseModel):
    id: str
    name: str
    source: Literal["identity", "script", "location", "prop", "manual"]
    source_id: str
    uses: list[ProductionUse]


RelationName = Annotated[str, Field(max_length=128)]


class PropRelation(BaseModel, extra="forbid", str_strip_whitespace=True):
    """剧本位置上的人工记录，可引用未出场者。留空代表无明确依据。"""
    item_id: str | None
    owner: RelationName
    giver: RelationName
    holder: RelationName
    user: RelationName
    missed: RelationName
    receiver: RelationName


class ObjectDesign(BaseModel, extra="forbid"):
    """本场的表现用途。群体总数包含已单列的同场制作对象。"""
    scene_id: str
    object_id: str
    purposes: list[Literal["subject", "background", "costume", "location", "prop"]]
    total: int | None = Field(None, ge=1, le=2147483647, strict=True)
    members: list[str]
    relations: list[PropRelation]
    look_id: UUID | None = Field(None, exclude_if=lambda value: value is None)
    reference_file_id: str | None = Field(None, min_length=1, max_length=64, exclude_if=lambda value: value is None)
    reference_note: str = Field("", max_length=1000, exclude_if=lambda value: not value)
    variation: str = Field("", max_length=500, exclude_if=lambda value: not value)


class ObjectChoice(BaseModel, extra="forbid"):
    """本场制作取舍独立保存，不清除用途或剧本参与。"""
    method: Literal["independent", "background", "part", "combined", "exclude", "other", "defer"]
    part_of: str | None = None


class ObjectDecision(BaseModel, extra="forbid"):
    scene_id: str
    object_ids: list[str] = Field(min_length=1)
    choice: ObjectChoice


class ObjectDesignRead(ObjectDesign):
    choice: ObjectChoice | None = None

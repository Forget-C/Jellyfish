"""拍摄方案以章节为归属，导演决定独立于正式剧本。"""
from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, ValidationInfo, field_validator, model_validator

from app.core.contracts.directing.common import Role
from app.core.contracts.model_capabilities import VideoOperationMode
from app.schemas.studio.production_position import ShotProductionPosition
from app.schemas.studio.production_objects import (ActorPhotoChoice, LookPhotoChoice, ManualObject, ObjectDecision, ObjectDesign, ObjectDesignRead,
                                                  ParticipantArrangement, ProductionObject, SceneCharacter, SharedLook, SharedLookRead)
from app.schemas.studio.projects import ProjectRequirements
from app.schemas.studio.shot_content import FixedImage, PlayerImage, ShotContent
from app.schemas.structured_script import AdoptedScript, ScriptContinuity


class SharedDirection(BaseModel):
    """多个正式剧本位置共用同一份文字。"""
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    targets: list[str] = Field(min_length=2)
    text: str = Field(min_length=1)


class ArtDecision(BaseModel):
    """场所按项目档案编号引用，临时陈设与待核实项只进入本场文字。"""
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    place_id: str = Field("", max_length=64)
    text: str = Field(min_length=1)


class EditingDecision(BaseModel):
    """按场次记录剪辑意图，制作边界和备选拍法不进入播放顺序。"""
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    coverage: str = Field(min_length=1)
    transition: str = ""
    continuity: str = ""
    production: str = ""
    alternate: str = ""


class SoundDecision(BaseModel):
    """条目编号唯一引用剧本中的台词、说话人和顺序。计划不改剧情认知或实际结果。"""
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    layers: str = Field(min_length=1)
    delivery: str = ""
    coverage: str = ""
    audience: str = ""
    audible: str = ""
    heard: str = ""
    understood: str = ""
    believed: str = ""
    implementation: str = ""


class CameraDecision(BaseModel):
    """保留采用时的画幅供后续比较，改变方案要求不重写决定。"""
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    video_ratio: str = Field(max_length=16)
    text: str = Field(min_length=1)


class ShootingSpace(BaseModel):
    """按采用美术的场次共享人工核定的空间关系，未核实部分单列。"""
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    targets: list[str] = Field(min_length=1)
    layout: str = Field(min_length=1)
    passage: str = ""
    visibility: str = ""
    audibility: str = ""
    unverified: str = ""
    conflict: bool = False


class BlockingMove(BaseModel):
    """单个参与位置的动作。仅需通道的移动受通行条件限制。"""
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    participant: str = Field(min_length=1)
    start: str = Field(min_length=1)
    facing: str = ""
    focus: str = ""
    path: str = Field(min_length=1)
    speed: str = ""
    contact: str = ""
    reaction: str = ""
    end: str = Field(min_length=1)
    needs_passage: bool = False


class BlockingDecision(BaseModel):
    """按发生顺序保存各方职责。一次交接仅有一个结果，无独立完成标志。"""
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    trigger: str = Field(min_length=1)
    continuity: str = ""
    outcome: Literal["none", "pending", "missed", "caught"]
    moves: list[BlockingMove] = Field(min_length=1)

    @model_validator(mode="after")
    def validate_moves(self):
        if len({move.participant for move in self.moves}) != len(self.moves):
            raise ValueError("同一参与者的动作请合并填写")
        if self.outcome != "none" and sum(bool(move.contact) for move in self.moves) < 2:
            raise ValueError("交接须注明双方各自的动作")
        return self


class ContinuityNote(BaseModel):
    """每个承接位置单独记录创作者指定的必要依据，不发起分镜任务。"""
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    edge: ScriptContinuity
    need: Literal["script", "board", "footage", "look"]
    look_id: str | None = Field(None, min_length=1, exclude_if=lambda value: value is None)
    observation: str = Field("", max_length=1000, exclude_if=lambda value: not value)
    action: Literal["", "repair", "carry", "defer", "exception", "redo"] = Field("", exclude_if=lambda value: not value)
    reason: str = Field("", max_length=500, exclude_if=lambda value: not value)
    basis: str = Field("", exclude_if=lambda value: not value)
    shot: str = Field("", max_length=128, exclude_if=lambda value: not value)

    @model_validator(mode="after")
    def validate_note(self):
        if self.look_id and self.need != "look" or self.shot and self.need != "footage":
            raise ValueError("请核对承接类别与指定依据")
        if self.action and self.action != "exception" and not self.observation:
            raise ValueError("处理实际偏差前请填写人工确认的实际表现")
        if bool(self.action) != bool(self.reason) or bool(self.action) != bool(self.basis):
            raise ValueError("处理承接时请同时说明理由与依据")
        return self


class CuePlacement(BaseModel):
    """相对场首的播放区间。重现引用原次序，只占用播放时间。"""
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, strict=True, allow_inf_nan=False)
    ordinal: int = Field(ge=1, le=100)
    position: str = Field(min_length=1, max_length=200)
    start: float = Field(ge=0, le=86400)
    duration: float = Field(gt=0, le=86400)
    replay: bool


class SharedCue(BaseModel):
    """按剧本条目共享剧情次数，反应须等触发条目的最后一次发生结束。"""
    model_config = ConfigDict(extra="forbid", strict=True)
    count: int = Field(ge=1, le=100)
    after: str
    placements: list[CuePlacement] = Field(min_length=1, max_length=200)


class PlanCarry(BaseModel):
    """创作者为后场明确引用的剧本条目，独立于由改编任务生成的出处。"""
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    source: str
    target: str
    participant: str
    subject: str = Field(min_length=1, max_length=100)
    need: Literal["script", "note", "look", "footage", "material", "board"]
    explanation: str = Field(max_length=1000)

    @model_validator(mode="after")
    def check_explanation(self):
        if (self.need == "note") != bool(self.explanation):
            raise ValueError(f"请核对{self.subject}的承接说明")
        return self


class PlanDirection(BaseModel):
    """方案采用的整体阐述、局部导演决定和按场次定位的美术、摄影、剪辑、按条目定位的声音与走位及按参与者定位的临场表演。"""
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, json_schema_mode_override="validation")
    cues: dict[str, SharedCue] = Field(default_factory=dict, exclude_if=lambda value: not value)
    carry: list[PlanCarry] = Field(default_factory=list, exclude_if=lambda value: not value)
    continuity: list[ContinuityNote] = Field(default_factory=list, exclude_if=lambda value: not value)
    blocking: dict[str, BlockingDecision] = Field(default_factory=dict, exclude_if=lambda value: not value)
    editing: dict[str, EditingDecision] = Field(default_factory=dict, exclude_if=lambda value: not value)
    performance: dict[str, Annotated[str, Field(min_length=1)]] = Field(default_factory=dict, exclude_if=lambda value: not value)
    spaces: list[ShootingSpace] = Field(default_factory=list, exclude_if=lambda value: not value)
    camera: dict[str, CameraDecision] = Field(default_factory=dict, exclude_if=lambda value: not value)
    sound: dict[str, SoundDecision] = Field(default_factory=dict, exclude_if=lambda value: not value)
    art: dict[str, ArtDecision] = Field(default_factory=dict, exclude_if=lambda value: not value)
    shared: list[SharedDirection] = Field(default_factory=list, exclude_if=lambda value: not value)
    reasons: dict[str, Annotated[str, Field(min_length=1)]] = Field(default_factory=dict, exclude_if=lambda value: not value)
    statement: str = ""
    decisions: dict[str, Annotated[str, Field(min_length=1)]] = Field(default_factory=dict)


class PlanTiming(BaseModel, extra="forbid"):
    """同一位置的硬性秒数、可调整目标及文字节奏独立保留。"""
    exact: float | None = Field(None, gt=0, strict=True, allow_inf_nan=False)
    target: float | None = Field(None, gt=0, strict=True, allow_inf_nan=False)
    pace: str = ""


class PlanRequirements(ProjectRequirements):
    """本方案实际保留的整套要求，留空的字段不回退到项目设置。"""
    model_config = ConfigDict(extra="forbid")
    style_reference: str = ""
    target_video_model: str = Field("", description="创作者填写的意向名称，不授权调用")
    timings: dict[str, PlanTiming] = Field(default_factory=dict, description="空键为全方案，其余为场次或剧情条目 ID")
    visual_style: str = ""
    video_ratio: str = Field(default="", max_length=16)


class PlanEditorRequest(BaseModel, extra="forbid"):
    """窗口每次打开使用新凭据。接管须带上所见归属版本，刷新可凭原凭据移交。"""
    edit_token: UUID
    action: Literal["open", "renew", "takeover", "release"]
    previous_token: UUID | None = None
    expected: UUID | None = None


class PlanEditorRead(BaseModel):
    """归属版本仅供竞争核对，不可作为写凭据。"""
    version: UUID | None
    owner: str | None
    writable: bool


ObjectQuestion = Literal["missing", "group", "independent", "appearance"]


class ObjectProposal(BaseModel, extra="forbid", str_strip_whitespace=True):
    """名称逐字取自本条。归属和形象只允许指向已列入的本条对象。"""
    name: str = Field(min_length=1, max_length=128)
    reason: str = Field(min_length=1, max_length=500)
    object_id: str = ""
    variation: str = Field("", max_length=500)


class ObjectReview(BaseModel, extra="forbid"):
    """选用与拒绝的下标互斥。未表态的建议保持暂缓。"""
    rejected: list[Annotated[int, Field(strict=True, ge=0)]] = Field(default_factory=list, max_length=12)
    task_id: str = Field(min_length=1, max_length=64)
    selected: list[Annotated[int, Field(strict=True, ge=0)]] = Field(max_length=12)


class ReviewedProposal(ObjectProposal):
    rejected: bool = Field(False, exclude_if=lambda value: not value)
    item_id: str
    selected: bool


class ShotBeat(BaseModel, extra="forbid"):
    """本镜内的并行声画和局部停顿，起点和持续时长均以秒计。"""
    kind: Literal["picture", "offscreen", "pause", "voiceover", "sound", "black"]
    start: float = Field(ge=0, strict=True, allow_inf_nan=False)
    seconds: float = Field(gt=0, strict=True, allow_inf_nan=False)


class DialogueBeat(BaseModel, extra="forbid"):
    """本镜起点起算。对白引用正式条目，从一开始计 Unicode 码点，含首尾。"""
    kind: Literal["dialogue"]
    start: float = Field(ge=0, strict=True, allow_inf_nan=False)
    seconds: float = Field(gt=0, strict=True, allow_inf_nan=False)
    item_id: str
    first: int = Field(ge=1, strict=True)
    last: int = Field(ge=1, strict=True)


class ShotTiming(BaseModel):
    estimated: float
    lines: Annotated[list[str], Field(default_factory=list)]
    issues: Annotated[list[str], Field(default_factory=list)]


class ShotSourceRange(BaseModel, extra="forbid", str_strip_whitespace=True):
    """镜内各剧本条目承担的声画及转入下一段的位置，独立于剧本原文。"""
    scope: str = Field(min_length=1)
    handoff: str = ""


class PlanShot(ShotContent):
    """方案内稳定镜头编号与正式剧本条目，列表位置仅表示呈现顺序。"""
    id: UUID
    item_ids: list[str] = Field(min_length=1)
    beats: list[ShotBeat | DialogueBeat] = Field(default_factory=list, exclude_if=lambda value: not value)
    source_ranges: dict[str, ShotSourceRange] = Field(default_factory=dict, exclude_if=lambda v: not v)
    redesigned: bool = Field(False, strict=True, exclude_if=lambda v: not v, description="本镜已确认局部重做")
    original_number: str | None = Field(None, min_length=1, max_length=64, description="原稿指定镜号，创建后保留")
    limit_seconds: float | None = Field(None, gt=0, strict=True, allow_inf_nan=False, description="人工时长上限，独立于预计时长")


class MergeShots(BaseModel, extra="forbid", str_strip_whitespace=True):
    """提交相邻镜头和人工确认的连续拍法，其余内容从所见修订恢复。"""
    first: UUID
    second: UUID
    id: UUID
    technique: str = Field(min_length=1)


class ShotMergeRecord(BaseModel):
    """按合镜时的顺序保存两阶段来源、拍法与局部时限。"""
    originals: list[PlanShot]
    child: UUID


class ShotCut(BaseModel, extra="forbid", str_strip_whitespace=True):
    kind: Literal["action", "dialogue", "sound", "time", "script"]
    note: str = Field(min_length=1)


class SplitShot(ShotCut):
    """一次切点产生两镜，未定的声画落点留待拆分后指定，其余局部设计默认归前镜。"""
    shot_id: UUID
    parts: list[PlanShot] = Field(min_length=2, max_length=2)
    second_designs: list[str] = Field(default_factory=list)


class ShotSplitRecord(ShotCut):
    """保留原画面和约束，供连续拆镜后回看。"""
    original: PlanShot
    children: list[UUID]
    unassigned_cues: dict[str, str] = Field(default_factory=dict, exclude_if=lambda v: not v,
                                             description="拆分当时归属不明的声画来源及原说明，当前状态见分镜核对")


DesignStatus = Literal["here", "elsewhere", "production", "exception", "conflict"]


class ApplyDesign(BaseModel, extra="forbid", str_strip_whitespace=True):
    """单镜落实一条共同要求。由他镜承担时须指定已落实的镜头。"""
    shot_id: UUID
    cue_start: float | None = Field(None, ge=0, strict=True, allow_inf_nan=False, description="本镜落实共用声画时机时相对镜头起点的秒数")
    source: str = Field(min_length=1)
    status: DesignStatus
    note: str = Field(min_length=1)
    other_id: UUID | None = None
    technique: str | None = Field(None, min_length=1)

    @model_validator(mode="after")
    def validate_other(self):
        if (self.status == "elsewhere") != bool(self.other_id) or self.other_id == self.shot_id:
            raise ValueError("请核对实际承担要求的另一镜")
        return self


class PlanVideoSelection(BaseModel, extra="forbid", str_strip_whitespace=True):
    """创建时选择全方案起点，已有方案只改指定场次。"""
    scene_id: str | None = Field(None, min_length=1)
    model_id: str | None = Field(min_length=1, description="模型编号，null 明确仅做设计")


class PendingBridge(BaseModel, extra="forbid"):
    """只保留接点要求，等待人工选帧。"""
    kind: Literal["manual"]


class OutputBridge(BaseModel, extra="forbid"):
    """动态取本段未来输出的文件末帧，不代表已选取。"""
    kind: Literal["last_frame"]
    position_id: str = Field(min_length=1)


class AlternativeBridge(BaseModel, extra="forbid"):
    """固定选用本镜图片计划中的项目原件，仅作视觉承接依据。"""
    kind: Literal["alternative"]
    file_id: str = Field(min_length=1, max_length=64)


class FollowStillBridge(BaseModel, extra="forbid"):
    """仅跟随本镜指定图片位置的当前原件，未绑定原件时等待。"""
    kind: Literal["follow_still"]
    still_id: str = Field(min_length=1)


class SegmentNotes(BaseModel, extra="forbid", str_strip_whitespace=True):
    """在镜内使用范围记录声画和实际发生次数。来源只追溯拆合，不绑定素材。"""
    action: str = ""
    count: int | None = Field(None, strict=True, ge=0)
    dialogue: str = ""
    pause: str = ""
    sound: str = ""
    sources: list[str] = Field(default_factory=list)
    bridge: PendingBridge | OutputBridge | AlternativeBridge | FollowStillBridge | None = Field(None, exclude_if=lambda value: value is None)


class VideoImageSource(BaseModel, extra="forbid", str_strip_whitespace=True, json_schema_mode_override="validation"):
    """目标准确到本镜的参与者或其动作片段。"""
    participant_id: str = Field(min_length=1)
    span_id: UUID | None = Field(None, exclude_if=lambda v: v is None)


class VideoImageInput(BaseModel, extra="forbid", str_strip_whitespace=True):
    """一次图片输入可对应多个同用途的本镜原件指向。"""
    file_id: str = Field(min_length=1, max_length=64)
    role: Literal["start_frame", "end_frame", "key_frame", "subject", "reference"]
    treatment: str = Field(min_length=1, max_length=500)
    sources: list[VideoImageSource] = Field(min_length=1)


class VideoPosition(BaseModel, json_schema_mode_override="validation", extra="forbid", allow_inf_nan=False, str_strip_whitespace=True):
    """主拍法沿用镜头 UUID。起止为镜内秒，生成时长可包含余量。"""
    shot_id: UUID
    approach_id: UUID
    position: ShotProductionPosition
    segment: SegmentNotes | None = Field(None, exclude_if=lambda value: value is None)
    start_seconds: float = Field(ge=0, strict=True)
    end_seconds: float = Field(gt=0, strict=True)
    model_id: str = Field(min_length=1)
    mode: VideoOperationMode
    resolution: str | None = Field(None, min_length=1)
    ratio: str = Field(min_length=1)
    seconds: int = Field(gt=0, strict=True)
    audio: bool | None = Field(None, strict=True)
    references: list[Literal["image", "video", "audio"]] = Field(default_factory=list)
    image_inputs: list[VideoImageInput] = Field(default_factory=list, exclude_if=lambda v: not v)


class VideoAlternative(BaseModel, extra="forbid"):
    """按顺序替代连续主位置，备选位置共用独立拍法编号。"""
    source_ids: list[str] = Field(min_length=1)
    positions: list[VideoPosition] = Field(min_length=1)


class VideoAlternativeRead(VideoAlternative):
    selected: bool


class AlternativeChoice(BaseModel, extra="forbid"):
    """核对衔接后切换指定范围，取消选择则恢复主拍法。"""
    approach_id: UUID
    selected: bool = Field(strict=True)


class StillPosition(BaseModel, extra="forbid", str_strip_whitespace=True):
    """主拍法下的单张图片或外部要求。项目图片仅作为计划来源。"""
    shot_id: UUID
    approach_id: UUID
    position: ShotProductionPosition
    source: str = Field("", max_length=512)
    file_id: str | None = Field(None, min_length=1, max_length=64)


class CorrectionChoice(BaseModel, extra="forbid"):
    """按任务回执共同处理已展示的局部修正。"""
    task_ids: list[str] = Field(min_length=1)
    action: Literal["adopt", "reject", "defer"]
    reason: Annotated[str, Field(max_length=500)] = ""

    @model_validator(mode="after")
    def check_choice(self):
        if len(set(self.task_ids)) != len(self.task_ids) or any(not key.strip() for key in self.task_ids):
            raise ValueError("请选择不同的任务")
        if self.action != "adopt" and not self.reason.strip():
            raise ValueError("请填写拒绝或暂缓原因")
        return self


class PositionPromptImage(FixedImage):
    """本镜已选的成员或动作片段图片。位置内输入顺序取引用列表次序。"""
    participant_id: str = Field(min_length=1)
    span_id: UUID | None = Field(None, exclude_if=lambda value: value is None)


class PositionPrompt(BaseModel, extra="forbid"):
    """方案内图片或视频正文，按镜头和拍法内的稳定位置定位。"""
    references: list[PositionPromptImage] = Field(default_factory=list, exclude_if=lambda value: not value)
    shot_id: UUID
    approach_id: UUID
    position_id: str = Field(min_length=1)
    purpose: Literal["image", "key_frame", "start_frame", "end_frame", "video", "segment"]
    text: str = Field(pattern=r"\S")


class PositionPromptRead(PositionPrompt):
    """编写时的正式镜头、位置与适用设计，后续修改制作安排不会刷新原依据。"""
    basis: dict


class PlanCast(SceneCharacter):
    """按制作角色选用本方案演员。明确传 null 解除，须核对当前方案和项目默认。"""
    actor_id: str | None = Field(max_length=64, pattern=r"\S")
    expected_actor_id: str | None
    expected_default_actor_id: str | None


class PlanActor(BaseModel):
    """保留选用时的演员和名称，当前不可用时提示重新选择。"""
    unavailable: bool = Field(False, exclude_if=lambda value: not value)
    id: str
    name: str


class LocalCast(SceneCharacter):
    """指定本场参与者或单个剧本条目，撤销整层与保留角色暂不选角分开。"""
    scope: Literal["scene", "action"]
    inherit: bool
    actor_id: str | None = Field(max_length=64, pattern=r"\S")


class PlanSave(BaseModel):
    project_defaults: dict[str, Annotated[str, Field(pattern="^[a-f0-9]{64}$")]] | None = Field(
        None, min_length=1, description="新建方案按参与者提交项目默认选角预览依据")
    local_cast: LocalCast | None = None
    look_photo: LookPhotoChoice | None = None
    actor_photo: ActorPhotoChoice | None = None
    write_prompt: PositionPrompt | None = None
    corrections: CorrectionChoice | None = None
    plan_still: StillPosition | None = Field(None, description="按位置新增或修改一项图片或外部安排")
    plan_alternative: VideoAlternative | None = None
    choose_alternative: AlternativeChoice | None = None
    plan_video: list[VideoPosition] | None = Field(None, min_length=1, description="同镜主拍法的完整视频安排")
    adopt_structure: str | None = Field(None, min_length=1, max_length=64, description="采用本修订明确授权的结构建议")
    adopt_draft: str | None = Field(None, min_length=1, max_length=64, description="采用已审分镜任务中的合格镜头")
    video_selection: PlanVideoSelection | None = Field(None, description="省略时新方案使用可规划默认模型，已有方案保持原值")
    apply_design: ApplyDesign | None = None
    add_shot: PlanShot | None = None
    edit_shot: PlanShot | None = None
    merge_shots: MergeShots | None = None
    split_shot: SplitShot | None = None
    move_shot: UUID | None = None
    delete_shot: UUID | None = None
    confirm_original: bool = Field(False, strict=True, description="本次已核对原稿保护要求，限所见方案修订")
    shot_position: int | None = Field(None, ge=1, strict=True, description="插入或移动后的呈现镜号，从 1 起。新增省略则追加")
    edit_token: UUID
    exclude_story_change: bool = Field(False, strict=True, description="创作者明确排除候选中的剧情变化建议")
    direction_task_id: str | None = Field(None, min_length=1, max_length=64, description="采用专业候选时传入原任务编号")
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    expected_project_requirements: PlanRequirements | None = Field(
        None, description="主动核对时提交所见项目要求，仅用于写入前检查，不存入方案")
    requirements: PlanRequirements | None = Field(None, description="整体替换本方案要求，省略或 null 保留原值")
    object_decision: ObjectDecision | None = None
    shared_look: SharedLook | None = None
    object_design: ObjectDesign | None = None
    plan_cast: PlanCast | None = None
    scene_character: SceneCharacter | None = None
    arrangement: ParticipantArrangement | None = None
    object_review: ObjectReview | None = None
    add_object: ManualObject | None = None
    direction: PlanDirection | None = Field(default=None, description="明确采用时提交完整决定，省略保留原值")
    name: str = Field(min_length=1, max_length=128)
    basis_version: str = Field(min_length=64, max_length=64)
    revision: int = Field(ge=0, description="首次创建传 0，更新传上次读取的修订")
    shooting_order: list[str] | None = Field(default=None, description="按计划拍摄顺序排列的场次 ID，省略保留原范围")


class PlanIdentity(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    name: str
    revision: int


class DeliveryImageChoice(BaseModel, extra="forbid"):
    """只覆盖本次交付的一个参与位置，不改写方案原图。"""
    participant_id: str = Field(min_length=1)
    span_id: UUID | None = Field(None, exclude_if=lambda v: v is None)
    reference: PlayerImage | Literal["none", "review"]


class DeliverySelection(BaseModel, extra="forbid"):
    position_ids: list[str] | None = Field(None, exclude_if=lambda ids: ids is None,
                                           description="本镜制作位置。备选须整组加入，且主拍法对应位置已存在或同时加入。首交省略为全部，补交需明确指定，空列表仅交设计。回执仅记录实际加入的位置。")
    image_choices: list[DeliveryImageChoice] = Field(default_factory=list, exclude_if=lambda v: not v)
    scene_id: str
    other_scene_ids: list[str] = Field(default_factory=list, exclude_if=lambda ids: not ids,
                                       description="按剧本场序明确纳入同一镜头的其余场次")
    shot_id: UUID


class FirstDeliveryRequest(DeliverySelection):
    """仅提交所见范围与依据，镜头和剧本都从正式方案取。"""
    request_id: UUID | None = Field(None, description="本次交付操作号。相同主体和内容重试只返回原回执，省略时不记录操作号。")
    revision: int = Field(gt=0)
    edit_token: UUID
    basis_version: str = Field(min_length=64, max_length=64)
    reviewed_canvas_revision: int | None = Field(None, gt=0, description="拆合或重分段时核对的原画布修订。")
    resegment: Literal["keep", "detach"] | None = Field(
        None, exclude_if=lambda v: v is None, description="重分段时将失配的原位置保留为备选，可同时解除原卡归属。")
    additional: list[DeliverySelection] = Field(default_factory=list, description="首镜之外明确纳入的文字镜头")


class AddedPlanShot(DeliverySelection):
    card_id: str


class OmittedShot(BaseModel):
    shot_id: UUID
    reason: str


class FirstDeliveryReceipt(BaseModel):
    """每次成功的固定对应，不随两侧后续修改漂移。"""
    chapter_id: str
    plan_id: str
    revision: int
    basis_version: str
    scene_id: str
    shot_id: UUID
    canvas_id: str
    canvas_revision: int
    card_id: str
    added: list[AddedPlanShot] = Field(default_factory=list, description="含首镜的完整对应，旧回执沿用单镜字段")
    omitted: list[OmittedShot] = Field(default_factory=list)


class PlanSummary(PlanIdentity):
    first_delivery: FirstDeliveryReceipt | None = Field(None, exclude_if=lambda value: value is None)
    updated_at: datetime
    scene_count: int
    storyboard_scene_count: int = Field(0, description="正式分镜覆盖全部条目且规则核对通过的场次数")
    delivered_scene_count: int = Field(0, description="完成分镜且全部正式镜头已加入画布的场次数")
    current_script: bool


class ShotDesign(BaseModel):
    """正式决定在一镜内的定位，来源键独立于镜头顺序。"""
    source: str
    cue_start: float | None = Field(None, exclude_if=lambda v: v is None)
    part: str
    target: str
    content: dict
    changed: bool = False
    status: DesignStatus | None = None
    note: str = ""
    other_id: UUID | None = None


class ShotIssue(BaseModel):
    """规则核对的实际镜头。整镜遗漏时按剧本顺序给出相邻锚点。"""
    target: str
    shot_ids: list[UUID]
    reason: str
    impact: str
    next_step: str
    review: bool = False


class ProductionHistory(BaseModel):
    """拆合原镜的只读安排，不作为当前制作输入。"""
    still_positions: list[StillPosition]
    video_positions: list[VideoPosition]
    alternatives: list[VideoAlternativeRead]
    position_prompts: list[PositionPromptRead]


DesignKey = Literal["camera", "intent", "picture", "sound", "duration", "continuity"]


class DesignChoice(BaseModel, extra="forbid"):
    action: Literal["keep", "adopt", "custom"]
    text: str | None = Field(None, pattern=r"\S")

    @model_validator(mode="after")
    def validate_text(self):
        if (self.action == "custom") != (self.text is not None):
            raise ValueError("仅自定义取舍需要填写内容")
        return self


class KeptDesign(BaseModel):
    base: str
    proposed: str
    actual: str
    source: str | None = None


class PromptFillRequest(BaseModel, extra="forbid"):
    request_id: UUID | None = Field(None, description="本次增量操作号。相同主体和内容重试只返回原回执。")
    revision: int = Field(gt=0)
    edit_token: UUID
    basis_version: str = Field(min_length=64, max_length=64)
    canvas_revision: int = Field(gt=0)
    card_id: str = Field(min_length=1, max_length=64)
    position_id: str = Field(min_length=1)


class PromptFillReceipt(BaseModel):
    canvas_id: str
    canvas_revision: int
    card_id: str
    position_id: str


class PromptReplacement(BaseModel, extra="forbid"):
    card_id: str = Field(min_length=1, max_length=64)
    position_id: str = Field(min_length=1)
    action: Literal["keep", "adopt", "edit"]
    text: str | None = Field(None, pattern=r"\S")

    @model_validator(mode="after")
    def check_edit(self):
        if (self.action == "edit") != (self.text is not None):
            raise ValueError("仅编辑候选时提交完整正文")
        return self


class PromptReplaceRequest(BaseModel, extra="forbid"):
    request_id: UUID | None = Field(None, description="本次增量操作号。相同主体和内容重试只返回原回执。")
    revision: int = Field(gt=0)
    edit_token: UUID
    basis_version: str = Field(min_length=64, max_length=64)
    canvas_revision: int = Field(gt=0)
    choices: list[PromptReplacement] = Field(min_length=1)


class PromptReplaceReceipt(BaseModel):
    canvas_id: str
    canvas_revision: int
    applied: list[str]
    kept: list[str]


class PromptFillTarget(BaseModel):
    current: str | None = None
    retained: bool = False
    shot_card_id: str
    card_id: str
    position_id: str
    text: str
    references: list[PositionPromptImage]
    blocked: str | None


class PromptFillReview(BaseModel):
    revision: int
    canvas_id: str
    canvas_revision: int
    targets: list[PromptFillTarget]


class VideoConfigChange(BaseModel):
    """一张生成卡本次涉及的配置整体，缺少可靠对应时只显示原因。"""
    shot_card_id: str
    position_id: str
    card_id: str | None
    reason: str | None
    previous: dict[str, str]
    actual: dict[str, str]
    proposed: dict[str, str]
    selectable: bool = False
    kept: bool = False
    decision_revision: int = 0


class VideoConfigReview(BaseModel):
    revision: int
    canvas_id: str
    canvas_revision: int
    changes: list[VideoConfigChange]


class DeliveryUndoReceipt(BaseModel):
    canvas_id: str
    canvas_revision: int
    restored: list[str]
    skipped: list[str]


class VideoConfigRequest(BaseModel, extra="forbid"):
    prompts: list[PromptReplacement] = Field(default_factory=list)
    action: Literal["update", "keep", "adopt"] = "update"
    decision_revision: int = Field(default=0, ge=0)
    request_id: UUID | None = Field(None, description="本次增量操作号。相同主体和内容重试只返回原回执。")
    revision: int = Field(gt=0)
    edit_token: UUID
    basis_version: str = Field(min_length=64, max_length=64)
    canvas_revision: int = Field(gt=0)
    card_id: str = Field(min_length=1, max_length=64)


class VideoConfigReceipt(BaseModel):
    prompts: list[str] = Field(default_factory=list)
    canvas_id: str
    canvas_revision: int
    applied: VideoConfigChange | None = None
    kept: VideoConfigChange | None = None


class DynamicUpdateRequest(BaseModel, extra="forbid"):
    """按当前方案的共同决定更新所选镜头的显式动态引用。"""
    request_id: UUID | None = Field(None, description="本次增量操作号。相同主体和内容重试只返回原回执。")
    revision: int = Field(gt=0)
    edit_token: UUID
    basis_version: str = Field(min_length=64, max_length=64)
    canvas_revision: int = Field(gt=0)
    shared_index: int = Field(ge=0)
    role: Role
    shot_ids: list[UUID] = Field(min_length=1)
    scene_ids: list[str] = Field(min_length=1)


class DynamicExpansion(BaseModel):
    """正式画布生成卡在当前与采用共同决定后的完整编译文字。"""
    before: str
    after: str


class DynamicUpdateReceipt(BaseModel):
    canvas_id: str
    canvas_revision: int
    shot_ids: list[UUID]
    role: Role
    text: str


class DesignUpdateRequest(BaseModel, extra="forbid"):
    """只有明确取舍的冲突可提交，未取舍的普通字段仍须沿用原值。"""
    request_id: UUID | None = Field(None, description="本次增量操作号。相同主体和内容重试只返回原回执。")
    revision: int = Field(gt=0)
    edit_token: UUID
    basis_version: str = Field(min_length=64, max_length=64)
    canvas_revision: int = Field(gt=0)
    selected: dict[str, list[DesignKey]] = Field(min_length=1)
    choices: dict[str, dict[DesignKey, DesignChoice]] = Field(default_factory=dict)

    @field_validator("selected")
    @classmethod
    def validate_selected(cls, selected):
        if any(not keys or len(keys) != len(set(keys)) for keys in selected.values()):
            raise ValueError("请选择不重复的设计字段")
        return selected

    @field_validator("choices")
    @classmethod
    def validate_choices(cls, choices, info: ValidationInfo):
        selected = info.data.get("selected", {})
        if any("continuity" in keys for keys in choices.values()):
            raise ValueError("对白、说话人与交接只能整组采用")
        if any(not set(keys).issubset(selected.get(card, [])) for card, keys in choices.items()):
            raise ValueError("取舍必须属于所选字段")
        return choices


class DesignUpdateReceipt(BaseModel):
    canvas_id: str
    canvas_revision: int
    applied: dict[str, list[DesignKey]]
    kept: dict[str, list[DesignKey]] = Field(default_factory=dict, exclude_if=lambda value: not value)


IncrementReceipt = DesignUpdateReceipt | DynamicUpdateReceipt | VideoConfigReceipt | PromptFillReceipt | PromptReplaceReceipt


class WithdrawShotRequest(BaseModel, extra="forbid"):
    """仅撤下一张退出交付范围的镜卡，不接受客户端提交替换文档。"""
    revision: int = Field(gt=0)
    edit_token: UUID
    basis_version: str = Field(min_length=64, max_length=64)
    canvas_revision: int = Field(gt=0)
    card_id: str = Field(min_length=1, max_length=64)
    run_ids: list[str]


class ShotWithdrawal(BaseModel):
    """按画布修订追查撤下决定，保留原交付对应。"""
    card_id: str
    canvas_revision: int
    model_ids: list[str]
    file_ids: list[str]


class PlanRead(PlanIdentity):
    plan_cast: dict[str, PlanActor] = Field(default_factory=dict, exclude_if=lambda value: not value,
                                            description="按制作角色编号保存的本方案实际选角")
    withdrawals: list[ShotWithdrawal] = Field(default_factory=list, exclude_if=lambda value: not value)
    kept_designs: dict[str, dict[str, KeptDesign]] = Field(default_factory=dict, exclude_if=lambda value: not value)
    applied_designs: dict[str, dict[str, str]] = Field(default_factory=dict, exclude_if=lambda value: not value,
                                                       description="按镜卡、字段保留最近实际应用的值，缺项沿用加入时依据")
    renamed_canvas_revision: int | None = Field(None, exclude_if=lambda value: value is None,
                                                description="首交后双方仅改名时可复用的画布修订，仍需核对实际画布")
    additions: list[FirstDeliveryReceipt] = Field(default_factory=list, exclude_if=lambda value: not value,
                                                   description="按实际加入顺序保留各批补镜对应")
    first_delivery: FirstDeliveryReceipt | None = Field(None, exclude_if=lambda value: value is None)
    production_history: ProductionHistory | None = Field(None, exclude_if=lambda value: value is None)
    position_prompts: list[PositionPromptRead] = Field(default_factory=list, exclude_if=lambda value: not value)
    shot_issues: list[ShotIssue] = Field(default_factory=list, exclude_if=lambda value: not value)
    shot_timing: dict[str, ShotTiming] = Field(default_factory=dict, exclude_if=lambda value: not value)
    shot_designs: dict[str, list[ShotDesign]] = Field(default_factory=dict)
    shot_merges: list[ShotMergeRecord] = Field(default_factory=list)
    shot_splits: list[ShotSplitRecord] = Field(default_factory=list)
    shots: list[PlanShot] = Field(default_factory=list)
    adopted_drafts: dict[str, list[UUID | None]] = Field(default_factory=dict, description="按任务内候选顺序记录正式镜头编号，未采用为 null")
    still_positions: list[StillPosition] = Field(default_factory=list)
    alternatives: list[VideoAlternativeRead] = Field(default_factory=list)
    video_positions: list[VideoPosition] = Field(default_factory=list)
    video_models: dict[str, str | None] = Field(default_factory=dict, description="按正式场次保存的目标模型编号，null 仅做设计")
    requirements: PlanRequirements | None
    chapter_id: str
    basis_version: str
    structured_script: AdoptedScript
    shared_looks: list[SharedLookRead] | None = None
    object_designs: list[ObjectDesignRead] | None = None
    object_reviews: list[ReviewedProposal] = Field(default_factory=list)
    production_objects: list[ProductionObject] = Field(default_factory=list)
    shooting_order: list[str]
    direction: PlanDirection | None
    design_reviews: dict[str, dict[str, list[str]]] = Field(
        default_factory=dict, description="按专业和采用位置列出已变化的直接依据")
    sync_reviews: list[str] = Field(default_factory=list, description="同步后留存的原决定，仅供核对，不作为正式依据")


class PlanSync(BaseModel, extra="forbid"):
    """两侧正式内容和方案编辑权均按预览时所见核对。"""
    edit_token: UUID
    revision: int = Field(gt=0)
    basis_version: str = Field(min_length=64, max_length=64)
    chapter_version: str = Field(min_length=64, max_length=64)
    confirm: bool = Field(strict=True)


class PlanSyncResult(BaseModel):
    """按稳定位置列出保留、留待核对及不可用的引用。"""
    retained: list[str] = Field(default_factory=list)
    review: list[str] = Field(default_factory=list)
    unavailable: list[str] = Field(default_factory=list)
    active_tasks: int = 0
    task_impacts: list[str] = Field(default_factory=list, description="本人专业任务的原依据、用量和换稿影响")


class PlanCopy(BaseModel, extra="forbid", str_strip_whitespace=True):
    """锁定来源修订和采用稿，指定章节版本时改用该版正式剧本另建。"""
    target_id: UUID
    name: str = Field(min_length=1, max_length=128)
    revision: int = Field(ge=1)
    basis_version: str = Field(min_length=64, max_length=64)
    chapter_version: str | None = Field(default=None, min_length=64, max_length=64)
    requirements: bool
    statement: bool
    designs: bool
    objects: bool
    object_ids: list[str] | None = Field(None, min_length=1, description="勾选制作对象时仅带入这些对象的安排与适用造型，省略则取全部")
    shot_ids: list[UUID] | None = Field(None, description="按原顺序复用指定正式镜头")
    still_shot_ids: list[UUID] | None = Field(None, description="带入这些镜头的图片及外部位置")
    approach_ids: list[UUID] | None = Field(None, description="视频主拍法及所选备选，备选须同时选主拍法")

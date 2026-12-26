"""正式剧本的场次、创作内容及实际保存依据。"""
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator


SCRIPT_CONTEXT = {'shot_number', 'camera', 'movement', 'duration', 'requirement', 'participants',
                  'location', 'time', 'storyline', 'layer', 'event', 'viewpoint', 'knowledge', 'restriction'}


_FIELDS = {
    'action': {'subject', 'objects', 'position'},
    'dialogue': {'speaker', 'addressee', 'listener', 'delivery', 'performance'},
    'description': {'subject', 'scope'},
    'sound': {'source', 'space'},
    'screen_text': {'carrier'},
    'transition': {'position'},
    'note': {'category', 'scope', 'background'},
}


class ScriptGuidance(BaseModel, extra='forbid'):
    """长期建议仅绑定一个范围，选段按原文码点保存。"""
    scope: Literal['chapter', 'selection', 'scene', 'item']
    text: str = Field(pattern=r'\S', max_length=2000)
    target: str | None = Field(None, min_length=1)
    start: int | None = Field(None, ge=0)
    excerpt: str | None = Field(None, pattern=r'\S')

    @model_validator(mode='after')
    def check_scope(self):
        """拒绝范围缺失或混用，避免局部建议扩散到全章。"""
        if ((self.scope in ('scene', 'item')) != bool(self.target)
                or (self.scope != 'selection' and self.start is not None)
                or (self.scope == 'selection') != bool(self.excerpt)):
            raise ValueError('请核对剧本建议范围')
        return self


class ScriptObject(BaseModel):
    """剧本内创作的对象不进入故事身份或制作档案。"""
    model_config = ConfigDict(extra='forbid')
    id: str = Field(pattern=r'\S')
    name: str = Field(pattern=r'\S')
    origin: Literal['manual']


class ScriptParticipant(BaseModel):
    """同一身份可在一场内多次独立出现，场内引用只按参与者编号匹配。"""
    model_config = ConfigDict(extra='forbid')
    id: str = Field(pattern=r'\S')
    name: str = Field(pattern=r'\S')
    position: str = ''
    identity_id: str | None = None
    object_id: str | None = None
    role_id: str | None = None


class ScriptParticipation(BaseModel):
    """一次出现的职责与表现独立于场内身份，空列表表示未明确。"""
    model_config = ConfigDict(extra='forbid')
    medium_id: str | None = None
    roles: Annotated[list[Literal['speaker', 'addressee', 'listener', 'source']], Field(default_factory=list)]
    modes: Annotated[list[Literal['present', 'voice', 'hidden', 'media', 'memory', 'imagined',
                                  'mentioned', 'reflection']], Field(default_factory=list)]


class ScriptHeader(BaseModel):
    """合并场次时随原首项保留场头及局部要求。"""
    model_config = ConfigDict(extra='forbid')
    id: str = Field(pattern=r'\S')
    heading: str = ''
    source_number: str = ''
    title: str = ''
    location: str = ''
    interior_exterior: str = ''
    time_of_day: str = ''
    story_time: str = ''
    narrative_form: str = ''
    notes: str = ''
    requirements: str = ''


class ScriptPiece(BaseModel, extra='forbid'):
    """拆项后仍以采用时的原项和码点区间核对，转换回执保持不变。"""
    original: str = Field(pattern=r'\S')
    start: int = Field(ge=0)
    end: int = Field(gt=0)


class ScriptLink(BaseModel):
    """单个场次或场内字段与原处的对应，位置按 Unicode 码点。"""
    model_config = ConfigDict(extra='forbid')
    target: str
    field: str
    start: int = Field(ge=0)
    end: int = Field(gt=0)
    excerpt: str


class ScriptRevision(BaseModel, extra='forbid'):
    """局部重做的原始交付与当前可手改正文分开核对。"""
    task_id: str = Field(pattern=r'\S')
    generated: str = Field(pattern=r'\S')
    source: bool


class ScriptAddition(BaseModel, extra='forbid'):
    """原文新补入项的出处独立于首次整稿转换回执。"""
    task_id: str = Field(pattern=r'\S')
    link: ScriptLink


class ScriptUpdate(BaseModel, extra='forbid'):
    """跨稿更新只保留本项新采用的出处，不覆盖首次整稿回执。"""
    task_id: str
    source_version: str
    links: list[ScriptLink] = Field(min_length=1)


class ScriptItem(BaseModel):
    """保留用户输入的空白和换行，只拒绝全空内容。"""
    model_config = ConfigDict(extra='forbid')
    id: str = Field(pattern=r'\S')
    kind: Literal['action', 'dialogue', 'description', 'sound', 'screen_text', 'transition', 'note']
    text: str = Field(pattern=r'\S')
    piece: ScriptPiece | None = None
    upstream: Annotated[ScriptUpdate | None, Field(exclude_if=lambda value: value is None)] = None
    revision: Annotated[ScriptRevision | None, Field(exclude_if=lambda value: value is None)] = None
    insertion: Annotated[ScriptAddition | None, Field(exclude_if=lambda value: value is None)] = None
    joined: Annotated[list[ScriptHeader], Field(default_factory=list)]
    participant_ids: Annotated[list[str], Field(default_factory=list)]
    participation: Annotated[dict[str, ScriptParticipation], Field(default_factory=dict)]
    attributes: Annotated[dict[str, str], Field(default_factory=dict)]

    @model_validator(mode='after')
    def check_attributes(self):
        """局部时空跨类型适用，其余字段只由对应类型解释。"""
        if self.insertion and (self.insertion.link.target != self.id or self.insertion.link.field != self.kind):
            raise ValueError('补入出处必须对应本项')
        if self.attributes.keys() - _FIELDS[self.kind] - SCRIPT_CONTEXT:
            raise ValueError('场内内容类型与字段不符')
        if self.participation.keys() - set(self.participant_ids):
            raise ValueError('参与方式须对应本项引用的参与者')
        roles = {'dialogue': {'speaker', 'addressee', 'listener'}, 'sound': {'source', 'listener'}}
        for detail in self.participation.values():
            if set(detail.roles) - roles.get(self.kind, set()):
                raise ValueError('参与职责不适用于本项内容')
            if len(set(detail.roles)) != len(detail.roles) or len(set(detail.modes)) != len(detail.modes):
                raise ValueError('参与职责或方式重复')
            if 'present' in detail.modes and {'voice', 'mentioned'} & set(detail.modes):
                raise ValueError('仅出声或仅提及不能同时在场')
        return self


class ScriptScene(ScriptHeader):
    """稳定场次标识独立于场序。"""
    participants: Annotated[list[ScriptParticipant], Field(default_factory=list)]
    items: list[ScriptItem] = Field(min_length=1)


class ScriptFact(BaseModel):
    """一次事实可在多项呈现，保留本次采用的上游判断和出处。"""
    model_config = ConfigDict(extra='forbid')
    targets: list[str] = Field(min_length=1)
    fact: dict


ContinuityKind = Literal['持有', '伤势', '空间位置', '外观', '未完动作', '认知', '时间', '前因', '必要条件']


class ScriptContinuity(BaseModel):
    """仅关联生效动作与需要该状态或前提的项，不按场序推断。"""
    model_config = ConfigDict(extra='forbid')
    source: str
    target: str
    kind: ContinuityKind
    subject: str = Field(pattern=r'\S')
    excerpt: str = Field(pattern=r'\S')
    start: int = Field(ge=0)
    end: int = Field(gt=0)


class PendingParticipant(BaseModel, extra='forbid'):
    """未决指代对应真实原处和剧本项。多个候选身份均不绑定。"""
    target: str
    reference: dict


class ScriptConversion(BaseModel):
    """候选首次生成时的范围、解释和原始映射，采用前对照任务回执。"""
    model_config = ConfigDict(extra='forbid')
    task_id: str
    basis_version: str
    start: int
    end: int
    explanations: list[dict]
    references: list[dict]
    pending_participants: Annotated[list[PendingParticipant], Field(default_factory=list, exclude_if=lambda v: not v)]
    links: list[ScriptLink]
    guidance: Annotated[list[dict], Field(default_factory=list, exclude_if=lambda value: not value)]
    continuity: Annotated[list[ScriptContinuity], Field(default_factory=list)]
    events: Annotated[list[ScriptFact], Field(default_factory=list)]
    relations: Annotated[list[ScriptFact], Field(default_factory=list)]
    fact_waits: Annotated[list[ScriptFact], Field(default_factory=list)]


class RemovedScriptScene(ScriptScene):
    """场内项全部移走后，原场头和局部要求仍可单独删除。"""
    items: list[ScriptItem]


class ScriptRemoval(BaseModel, extra='forbid'):
    """保留删场时的原项编号与拆分范围，只有创作者明确取舍才能采用。"""
    scene: RemovedScriptScene
    intentional: bool


class RecipientEdit(BaseModel, extra='forbid'):
    """剧本人工接收者覆盖同一转换回执内的交接判断。未决只指向实际承接项。"""
    event_index: int = Field(ge=0)
    started: str = Field(pattern=r'\S')
    pending: list[str]


class ScriptDraft(BaseModel):
    """手写稿提交时禁止空场和重复定位标识。"""
    model_config = ConfigDict(extra='forbid')
    notes: str = ''
    requirements: str = ''
    conversion: ScriptConversion | None = None
    objects: Annotated[list[ScriptObject], Field(default_factory=list)]
    scenes: list[ScriptScene] = Field(min_length=1)
    recipient_edits: Annotated[list[RecipientEdit], Field(default_factory=list)]
    removals: Annotated[list[ScriptRemoval], Field(default_factory=list)]

    @model_validator(mode='after')
    def distinct_ids(self):
        """同一剧本内场次与内容都须可唯一定位。"""
        ids = [row.id for scene in self.scenes for row in (scene, *scene.items, *scene.participants)]
        objects = {obj.id for obj in self.objects}
        if len(objects) != len(self.objects):
            raise ValueError('剧本对象编号重复')
        self._validate_removals()
        self._validate_pieces()
        for scene in self.scenes:
            for member in scene.participants:
                if member.object_id is not None and (
                        member.object_id not in objects or member.identity_id is not None or member.role_id is not None):
                    raise ValueError('剧本新增对象不能关联故事身份或角色')
                if member.object_id is None and not member.identity_id:
                    raise ValueError('请关联章节故事身份或剧本新增对象')
            participants = {person.id for person in scene.participants}
            for item in scene.items:
                ids.extend(header.id for header in item.joined)
                for detail in item.participation.values():
                    if detail.medium_id is not None and (
                            detail.medium_id not in objects or 'media' not in detail.modes):
                        raise ValueError('媒介物件须关联剧本对象及媒介呈现')
                used = set(item.participant_ids)
                if not used <= participants or len(used) != len(item.participant_ids):
                    raise ValueError('内容只能引用本场参与者且不可重复')
        if len(ids) != len(set(ids)):
            raise ValueError('剧本场次或内容编号重复')
        return self

    def _validate_removals(self):
        """检查当前表达与删减记录的并集，删除目标不能抹掉原来的核对责任。"""
        if any(not removal.intentional for removal in self.removals):
            raise ValueError('请先核对删场缺口，再保存剧本。')
        scenes = [*self.scenes, *(removal.scene for removal in self.removals)]
        ids = [row.id for scene in scenes for row in (scene, *scene.items)]
        ids.extend(header.id for scene in scenes for item in scene.items for header in item.joined)
        if len(set(ids)) != len(ids):
            raise ValueError('剧本场次或内容编号重复')
        if self.conversion and {link.target for link in self.conversion.links}.difference(ids):
            raise ValueError('请核对已移出的内容与删减决定')

    def _validate_pieces(self):
        """手改保留原处，但不能借拆项增加不存在或重叠的出处。"""
        links = {(link.target, link.field): link for link in self.conversion.links} if self.conversion else {}
        pieces = []
        originals = {}
        for scene in [*self.scenes, *(removal.scene for removal in self.removals)]:
            for item in scene.items:
                if piece := item.piece:
                    link = links.get((piece.original, item.kind))
                    if not link or not link.start <= piece.start < piece.end <= link.end:
                        raise ValueError('拆项位置超出原项出处')
                    if any(ref['start'] < piece.end < ref['end'] for ref in self.conversion.references):
                        raise ValueError('请保留完整的参与者引用')
                    originals[piece.original] = link
                    pieces.append((piece.original, piece.start, piece.end))
                    if (item.id == piece.original) != (piece.start == link.start):
                        raise ValueError('拆项首段须保留原项编号')
        pieces.sort()
        # 移出项也要保留，不能靠伪造缺口避开接收人核对。
        cursor = {key: link.start for key, link in originals.items()}
        for key, start, end in pieces:
            if cursor[key] != start:
                raise ValueError('拆项位置须连续且不能重复')
            cursor[key] = end
        if any(cursor[key] != link.end for key, link in originals.items()):
            raise ValueError('拆项须保留完整出处')


class ScriptIdentityBasis(BaseModel):
    """随采用稿保存的身份清单。留存确认只影响这份剧本的拍摄资格。"""
    status: Literal['missing', 'pending', 'confirmed']
    assignments: list[dict]


class AdoptedScript(ScriptDraft):
    """来源与正式原文快照由服务端填入，后续改稿不覆盖。"""
    origin: Literal['manual', 'converted']
    source_text: str
    identity_basis: ScriptIdentityBasis | None = None

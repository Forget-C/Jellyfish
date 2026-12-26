"""整章原文分析只接受逐字引文，由服务端还原位置。"""
from collections import Counter
from typing import Literal, get_args

from pydantic import BaseModel, ConfigDict, Field, model_validator

from pydantic.json_schema import SkipJsonSchema

from app.core.contracts.directing.workspace import SourceSpan
from app.schemas.structured_script import ScriptLink, ScriptScene, ScriptGuidance
from app.schemas.source_explanations import SourceClassification, SourceMarker, SourceUse


class SourceIncrement(BaseModel):
    """按指定层级和资源批准一项额度。"""
    model_config = ConfigDict(extra='forbid')
    scope: Literal['task', 'operation']
    resource: Literal['requests', 'input', 'output', 'tools', 'seconds', 'corrections']
    amount: int = Field(strict=True, gt=0)


class SourceDecision(BaseModel):
    """仅能答复当前任务正在等待的事项。"""
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    task_id: str
    question_id: str
    action: Literal['answer', 'deny', 'unknown', 'refuse', 'defer', 'stop', 'reject', 'revoke', 'extend']
    amount: int | None = Field(None, strict=True, gt=0)
    increments: list[SourceIncrement] | None = Field(None, min_length=1, max_length=12, exclude_if=lambda v: v is None)
    answer: str | None = Field(None, min_length=1, max_length=500)


class FactTarget(BaseModel):
    """读取本稿背景不改变事实写入目标。更新使用创作者指定的变化段。"""
    model_config = ConfigDict(extra='forbid')
    mode: Literal['first', 'full', 'selection', 'update', 'handoff', 'object']
    span: SourceSpan | None = Field(None, exclude_if=lambda value: value is None)
    identity_id: str | None = Field(None, min_length=1, exclude_if=lambda value: value is None)

    @model_validator(mode='after')
    def check_target(self):
        """局部补查缺少明确目标时禁止回退到全章。"""
        if ((self.mode in ('selection', 'update', 'handoff')) != (self.span is not None)
                or (self.mode == 'object') != (self.identity_id is not None)):
            raise ValueError('请核对剧情事实分析目标')
        return self


class ReviewItem(BaseModel, extra='forbid'):
    """本机稿按当前表达顺序提供，原文由服务端按位置取字。"""
    text: str
    spans: list[SourceSpan]
    intentional: bool = False


class ScriptReview(BaseModel, extra='forbid'):
    """定向核对不得默认扩大为全篇。"""
    mode: Literal['targeted', 'full']
    items: list[ReviewItem] = Field(min_length=1)


class RewriteScene(BaseModel, extra='forbid'):
    """当前剧本中的场序与获准发送的内容。"""
    position: int = Field(ge=1, strict=True)
    scene: ScriptScene


class ScriptInsertion(BaseModel, extra='forbid'):
    """补入是新项。场内位置由前一项的稳定标识确定，空值表示场首。"""
    target: str = Field(pattern=r'\S')
    scene_id: str = Field(pattern=r'\S')
    position: int = Field(ge=1, strict=True)
    after: str | None = Field(None, pattern=r'\S')
    kind: Literal['action', 'dialogue', 'description', 'sound', 'screen_text', 'transition', 'note']


class ScriptRewrite(BaseModel, extra='forbid'):
    """仅发送可重做的项和另行批准的相邻场。"""
    selection: SourceSpan | None = None
    sources: list[ScriptLink] = Field(default_factory=list)
    insertion: ScriptInsertion | None = None
    targets: list[RewriteScene]
    neighbors: list[RewriteScene] = Field(default_factory=list)
    guidance: list[ScriptGuidance] = Field(default_factory=list)

    @model_validator(mode='after')
    def check_selection(self):
        """拒绝歧义标识、越区语境及不属于本次范围的建议。"""
        if self.insertion:
            self.check_insertion()
            return self
        if not self.targets:
            raise ValueError('请选择剧本重做目标')
        scenes = [*self.targets, *self.neighbors]
        item_ids = [item.id for row in scenes for item in row.scene.items]
        positions = {row.position for row in self.targets}
        if (len(set(item_ids)) != len(item_ids) or len({row.scene.id for row in scenes}) != len(scenes)
                or len({row.position for row in scenes}) != len(scenes)
                or any(not {row.position - 1, row.position + 1} & positions for row in self.neighbors)):
            raise ValueError('请核对剧本重做范围与相邻场次')
        allowed = {'chapter': {None}, 'scene': {row.scene.id for row in self.targets},
                   'item': {item.id for row in self.targets for item in row.scene.items}}
        if self.selection or self.sources:
            self.check_sources(allowed['item'])
        if any(note.target not in allowed.get(note.scope, set()) for note in self.guidance):
            raise ValueError('建议不属于重做范围')
        return self

    def check_insertion(self):
        """未映射选段只能新建一项，不可附带重写其他内容。"""
        span, insert = self.selection, self.insertion
        if (self.targets or self.neighbors or not span or len(self.sources) != 1
                or any(note.scope != 'chapter' for note in self.guidance)):
            raise ValueError('请单独指定补入位置')
        link = self.sources[0]
        if (insert.target in (insert.after, insert.scene_id) or link.target != insert.target
                or link.field != insert.kind or link.start != span.start or link.end != span.end):
            raise ValueError('请核对补入出处与位置')

    def check_sources(self, targets: set[str]):
        """每个授权目标必须至少有一处选段内的引用，其余出处只随对应目标送核。"""
        span = self.selection
        if not span or not self.sources or any(link.target not in targets for link in self.sources):
            raise ValueError('请核对原文重转范围')
        if {link.target for link in self.sources if link.start < span.end and span.start < link.end} != targets:
            raise ValueError('所选剧本内容未引用该选段')


class AnalysisInput(BaseModel):
    """任务受理时固定的章节内容。"""
    batch_questions: list[dict[str, str]] = Field(default_factory=list, exclude_if=lambda value: not value)
    clue_project: str | None = Field(None, exclude_if=lambda value: value is None)
    fact_target: FactTarget | None = Field(None, exclude_if=lambda value: value is None)
    rewrite: ScriptRewrite | None = Field(None, exclude_if=lambda value: value is None)
    semantic: ScriptReview | None = Field(None, exclude_if=lambda value: value is None)
    script_resume: dict | None = Field(None, exclude_if=lambda value: value is None)
    script_guidance: list[dict] = Field(default_factory=list, exclude_if=lambda value: not value)
    script_basis: str | None = Field(None, exclude_if=lambda value: value is None)
    outline_only: bool = Field(default=False, exclude_if=lambda value: not value)
    facts_only: bool = Field(default=False, exclude_if=lambda value: not value)
    references_only: bool = Field(default=False, exclude_if=lambda value: not value)
    identity_only: bool = Field(default=False, exclude_if=lambda value: not value)
    classification_only: bool = Field(default=False, exclude_if=lambda v: not v)
    suggestion: str = Field(default='', max_length=2000, exclude_if=lambda value: not value)
    authorized: list[list[int]] = Field(default_factory=list, exclude_if=lambda value: not value)
    raw_text: str
    explanations: list[dict]
    classifications: list[dict]
    identities: list[dict]
    decisions: list[dict]
    prior: dict[str, list[dict]] = Field(default_factory=dict, exclude_if=lambda value: not value)


class ContextFeature(BaseModel):
    """特征按用途筛选，类别开放给剧本特有线索。"""
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    kind: str = Field(min_length=1)
    detail: str = Field(min_length=1)
    purpose: Literal['辨认', '剧情', '连续性', '制作']
    duration: Literal['长期', '阶段性', '瞬时', '未知']
    change: Literal['成立', '变化', '否定', '结束'] | None = Field(default=None, exclude_if=lambda value: value is None)
    condition: str | None = Field(default=None, min_length=1)
    exception: str | None = Field(default=None, min_length=1)


class EventParticipant(BaseModel):
    """角色按本次事件记录，无须制作对象。"""
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    role: str = Field(min_length=1)
    name: str = Field(min_length=1)
    # 仅供共享候选工具的事件内引用，不扩展普通入口的模型提示。
    ref: SkipJsonSchema[str | None] = Field(None, min_length=1, exclude_if=lambda v: v is None)
    kind: SkipJsonSchema[str | None] = Field(None, min_length=1, exclude_if=lambda v: v is None)
    features: list[ContextFeature] = Field(default_factory=list, exclude_if=lambda value: not value)


class CharacterBelief(BaseModel):
    """角色认知允许与故事事实相悖。"""
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    character: str = Field(min_length=1)
    belief: str = Field(min_length=1)


CandidateRelation = Literal['owns', 'holds', 'keeps']
CANDIDATE_RELATIONS = get_args(CandidateRelation)


class ObjectRelation(BaseModel):
    """有方向的事件内联系，结束与原文明示否定分开记录。"""
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    subject: str = Field(min_length=1)
    kind: Literal['持有', '所属', '使用', '位于', '成员归属', '部件归属', '影响', '亲属', '其他'] | SkipJsonSchema[CandidateRelation]
    target: str = Field(min_length=1)
    status: Literal['成立', '结束', '否定']


class StoryEvent(BaseModel):
    """事件发生范围与原文位置独立，梦境中的动作仅在梦中成立。"""
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    action: str = Field(min_length=1)
    nature: Literal['实际发生', '计划', '假设', '否定', '回顾', '待定']
    story_time: str = Field(min_length=1)
    layer: Literal['现实', '回忆', '梦境', '转述', '平行世界', '待定']
    participants: list[EventParticipant] = []
    relations: list[ObjectRelation] = Field(default_factory=list, exclude_if=lambda value: not value)
    beliefs: list[CharacterBelief] = []
    restriction: str | None = Field(default=None, min_length=1)
    audience: str = Field(min_length=1)

    @model_validator(mode='after')
    def check_relations(self):
        """两端必须分别对应事件中的一位参与者。"""
        counts = Counter(person.ref or person.name for person in self.participants)
        for link in self.relations:
            if link.subject == link.target or counts[link.subject] != 1 or counts[link.target] != 1:
                raise ValueError('对象关系须指向两名可区分的参与者')
        return self


StateChange = Literal['observed', 'started', 'continued', 'changed', 'ended', 'denied']


class StateEvidence(BaseModel):
    """单处状态只在所在事件的时间与层次内成立。"""
    model_config = ConfigDict(extra='forbid', strict=True)
    change: StateChange
    value: str = Field(pattern=r'\S')
    start: int = Field(ge=0)
    excerpt: str = Field(pattern=r'\S')


class LocatedState(StateEvidence):
    """终点由原文计算。"""
    end: int


class LocatedParticipant(EventParticipant):
    """专项行动同时保留身份及该次出现的准确位置。"""
    states: list[LocatedState] = Field(default_factory=list, exclude_if=lambda value: not value)
    identity_id: str
    additional_roles: list[str] = Field(default_factory=list, exclude_if=lambda value: not value)
    role_id: str | None = Field(None, exclude_if=lambda value: value is None)
    start: int
    end: int
    excerpt: str


class ActionQuote(BaseModel):
    """动作或结果的原词，位置按全章字符计算。"""
    model_config = ConfigDict(extra='forbid', strict=True)
    start: int = Field(ge=0)
    end: int
    excerpt: str = Field(pattern=r'\S')


class EventAccount(ActionQuote):
    """同一事件的另一次叙述，不增加发生次数。"""
    viewpoint: str = Field(pattern=r'\S')
    told_at: str | None = Field(None, pattern=r'\S', exclude_if=lambda value: value is None)


class CauseSource(ActionQuote):
    action: str = Field(pattern=r'\S')


class EventCause(ActionQuote):
    """本次结果的一条联系，独立保留整组条件与因果依据。"""
    meaning: Literal['cause', 'joint', 'possible', 'inferred', 'motive', 'purpose', 'necessary']
    sources: list[CauseSource]


class EventTimeLink(ActionQuote):
    """以一次具体发生为参照，保留相对顺序和重叠程度。"""
    action: str = Field(pattern=r'\S')
    relation: Literal['之前', '之后', '期间', '局部重叠', '同时', '先后不明']


class HoldingTransfer(BaseModel):
    """一次完成的持有转移共享事件和结果依据，两个端点不可拆分。"""
    model_config = ConfigDict(extra='forbid', strict=True)
    ended: str
    started: str
    item: str


class LocatedStatement(ActionQuote):
    """陈述原词和范围共同指明判断，发言事件成立不代表内容属实。"""
    scope: str = Field(pattern=r'\S')
    channel: Literal['对话', '自称', '转述', '消息', '录音', '广播', '旁白', '内心独白', '回忆']
    stance: Literal['肯定', '否认', '未定']
    intent: Literal['反问', '玩笑', '试探', '承诺', '谎言', '误导', '不可靠'] | None = Field(
        None, exclude_if=lambda value: value is None)
    intent_basis: ActionQuote | None = Field(None, exclude_if=lambda value: value is None)

    @model_validator(mode='after')
    def check_intent(self):
        """失实不能推出蓄意欺骗。"""
        if bool(self.intent) != bool(self.intent_basis):
            raise ValueError('话语性质须有独立依据')
        return self


class LocatedReception(ActionQuote):
    """只记录此次实际听到的原词，理解须另附依据。"""
    channel: Literal['直接', '旁听', '明确回应', '观众']
    basis: ActionQuote
    understanding: ActionQuote | None = Field(None, exclude_if=lambda value: value is None)


class LocatedCognition(ActionQuote):
    """认知时间沿用事件时间，判断本身另有适用范围。"""
    scope: str = Field(pattern=r'\S')
    stance: Literal['相信', '猜测', '怀疑', '误认', '不相信', '拒信', '遗忘', '恢复记忆', '已知', '明确不知情', '原文留白', '本次未查清']
    basis: ActionQuote
    truth: bool | None
    when: str | None = Field(None, pattern=r"\S", exclude_if=lambda value: value is None)


class LocatedEvent(StoryEvent):
    """原文分段为事件及其参与者提供共同出处。"""
    model_config = ConfigDict(str_strip_whitespace=False)
    start: int
    end: int
    excerpt: str
    is_fact: bool
    participants: list[EventParticipant | LocatedParticipant] = []
    features: list[ContextFeature] = Field(default_factory=list, exclude_if=lambda value: not value)
    reception: LocatedReception | None = Field(None, exclude_if=lambda value: value is None)
    cognition: LocatedCognition | None = Field(None, exclude_if=lambda value: value is None)
    statement: LocatedStatement | None = Field(None, exclude_if=lambda value: value is None)
    transfer: HoldingTransfer | None = Field(None, exclude_if=lambda value: value is None)
    steps: list[ActionQuote] = Field(default_factory=list, exclude_if=lambda value: not value)
    outcome: ActionQuote | None = Field(None, exclude_if=lambda value: value is None)
    causes: list[EventCause] = Field(default_factory=list, exclude_if=lambda value: not value)
    time_links: list[EventTimeLink] = Field(default_factory=list, exclude_if=lambda value: not value)
    accounts: list[EventAccount] = Field(default_factory=list, exclude_if=lambda value: not value)


class IdentityClue(BaseModel):
    """针对本次候选关联的独立依据。"""
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    quote: str = Field(min_length=1)
    kind: Literal['直接', '间接', '弱相关', '明确不同', '误认', '镜像', '时空差异', '分身']
    against: str | None = Field(default=None, min_length=1, exclude_if=lambda value: value is None)
    condition: str = Field(min_length=1)


class LocatedClue(IdentityClue):
    """核对原文的绝对位置。"""
    start: int
    end: int


class Mention(BaseModel):
    """按片段内顺序提取，重复称谓逐处列出。"""
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    excerpt: str = Field(min_length=1)
    kind: Literal['姓名', '称谓', '描述']
    name: str = Field(min_length=1)
    conditions: str = ''
    target: str | None = None
    evidence: str | None = None
    via: list[str] = Field(default_factory=list, exclude_if=lambda value: not value)
    clues: list[IdentityClue] = []


class LocatedMention(Mention):
    """自动指向与人工身份记录独立保存。"""
    start: int
    end: int
    clues: list[LocatedClue] = Field(default_factory=list, exclude_if=lambda value: not value)
    identity_id: str
    question: str | None = Field(default=None, exclude_if=lambda value: value is None)
    origin: Literal['模型推断'] = '模型推断'


class TextFeature(ContextFeature):
    """身份未明时由原文提及或指代位置承载特征。"""
    anchor: Literal['提及', '指代注解']
    quote: str = Field(min_length=1)
    story_time: str = Field(min_length=1)
    layer: Literal['现实', '回忆', '梦境', '转述', '待定']


class LocatedFeature(TextFeature):
    """保留原文上下文及所指词语的绝对坐标。"""
    model_config = ConfigDict(str_strip_whitespace=False)
    start: int
    end: int
    excerpt: str
    passage_start: int


class RepeatedQuote(BaseModel):
    """重复证据按全章出现次序区分。"""
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    excerpt: str = Field(min_length=1)
    occurrence: int = Field(ge=1)


class Reference(BaseModel):
    """数字按全章提及顺序从一开始，字符串为已有身份编号。"""
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    excerpt: str = Field(min_length=1)
    role: str = Field(min_length=1)
    occurrence: int | None = Field(default=None, ge=1)
    targets: list[int | str]
    certainty: Literal['已确定', '有倾向', '多候选', '未知', '有意留白']
    scope: Literal['成员', '群体本身', '部分成员未知'] = '成员'
    concealed: bool = False
    origin: Literal['模型推断', '原文明示'] = '模型推断'
    reason: str = Field(min_length=1, max_length=1000)
    evidence: list[str | RepeatedQuote] = []
    # 旧结果未列依赖时仍按范围核对，显式空数组表示仅依据原文。
    explanation_ids: list[str] | None = Field(None, exclude_if=lambda value: value is None)


class ReferenceQuote(RepeatedQuote):
    """同组必须合读。反证仅用于显示冲突，不提供正向支持。"""
    group: int = Field(default=1, ge=1)
    purpose: Literal['反证'] | None = None
    condition: str | None = Field(None, min_length=1, max_length=500)


class ReadingReference(Reference):
    """专项分析的未知候选不作为目标，末条限制引文与真实所指分开定位。"""
    evidence: list[str | ReferenceQuote] = []
    role_id: str | None = Field(None, min_length=1, exclude_if=lambda value: value is None)
    candidates: list[str] = Field(default_factory=list, exclude_if=lambda value: not value)

    @model_validator(mode='after')
    def disclosure(self):
        if self.candidates and (self.certainty != '未知' or len(set(self.candidates)) != len(self.candidates)):
            raise ValueError('仅未知指代可附不重复的备选身份')
        if self.certainty == '有意留白' and (self.origin != '原文明示' or not self.evidence):
            raise ValueError('需引用原文明示的留白决定')
        if self.concealed and (self.certainty != '已确定' or len(self.evidence) < 2
                               or self.evidence[-1] in self.evidence[:-1]):
            raise ValueError('需分别引用真实所指及原文明示的揭示限制')
        return self


class MentionQuote(BaseModel):
    """提及及其依据均按原文单元内次序定位。"""
    model_config = ConfigDict(extra='forbid', strict=True, str_strip_whitespace=True)
    unit: int = Field(ge=1)
    excerpt: str = Field(min_length=1)
    occurrence: int | None = Field(None, ge=1)


class MentionCandidate(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True, str_strip_whitespace=True)
    target: str = Field(min_length=1)
    evidence: MentionQuote
    reason: str = Field(min_length=1)
    uncertainty: str = Field(min_length=1)


class IdentityQuestion(BaseModel):
    """仅供创作者核对，不能作为上游修正指令。"""
    model_config = ConfigDict(extra='forbid', strict=True, str_strip_whitespace=True)
    kind: Literal['漏人', '错合', '漏合', '新反证']
    counterevidence: list[MentionQuote] = Field(min_length=1)
    impact: str = Field(min_length=1)
    suggestion: str = Field(min_length=1)


class SourceMention(MentionQuote):
    question: IdentityQuestion | None = None
    kind: Literal['姓名', '称谓', '描述']
    candidates: list[MentionCandidate] = []


class ReferenceReading(BaseModel):
    """仅解释指定原文，不提交事件、身份和分类。"""
    model_config = ConfigDict(extra='forbid', strict=True)
    references: list[ReadingReference] = []
    mentions: list[SourceMention] = []


class ClassifiedPassage(BaseModel):
    """模型按原文顺序分段，不自行计算 Unicode 坐标。"""
    model_config = ConfigDict(extra='forbid')
    excerpt: str = Field(min_length=1)
    category: Literal['剧情正文', '剧本结构', '背景设定', '拍摄要求', '连续性说明', '跨集说明', '待定事项', '文档信息']
    marker: SourceMarker | None = None
    scope: str | None = Field(default=None, min_length=1, max_length=1000)
    keep: list[SourceUse] = []
    question: str | None = None


class PositionedPassage(ClassifiedPassage):
    """补交部分分类时以全章 Unicode 起点消除重复摘录歧义。"""
    start: int | None = Field(default=None, strict=True, ge=0)


class ClassificationReading(BaseModel):
    """独立分类不接收其他专项成果。"""
    model_config = ConfigDict(extra='forbid')
    classifications: list[PositionedPassage] = Field(min_length=1)


class Passage(ClassifiedPassage):
    """综合分析另含其他专项。"""
    references: list[Reference] = []
    mentions: list[Mention] = []
    features: list[TextFeature] = []
    events: list[StoryEvent] = []


class Reading(BaseModel):
    """主 Agent 的完整返回。"""
    model_config = ConfigDict(extra='forbid')
    classifications: list[Passage] = Field(min_length=1)


class AnalysisResult(BaseModel):
    """可按原文位置逐处核对的自动分类。"""
    rewrite_report: dict | None = Field(None, exclude_if=lambda value: value is None)
    semantic_report: dict | None = Field(None, exclude_if=lambda value: value is None)
    script_batches: list[dict] = Field(default_factory=list, exclude_if=lambda value: not value)
    script_repairs: list[dict] = Field(default_factory=list, exclude_if=lambda value: not value)
    script_waits: list[dict] = Field(default_factory=list, exclude_if=lambda value: not value)
    script_deferred: dict | None = Field(None, exclude_if=lambda value: value is None)
    script_candidate: dict | None = Field(None, exclude_if=lambda value: value is None)
    outline: dict | None = Field(None, exclude_if=lambda value: value is None)
    fact_target: FactTarget | None = Field(None, exclude_if=lambda value: value is None)
    source_mentions: list[dict] = Field(default_factory=list, exclude_if=lambda value: not value)
    reference_progress: dict | None = Field(None, exclude_if=lambda value: value is None)
    mention_issues: list[dict] = Field(default_factory=list, exclude_if=lambda value: not value)
    identity_reading: dict | None = Field(None, exclude_if=lambda value: value is None)
    classifications: list[SourceClassification]
    references: list[dict] = []
    mentions: list[LocatedMention] = []
    events: list[LocatedEvent] = []
    features: list[LocatedFeature] = []
    relations: list[dict] = Field(default_factory=list, exclude_if=lambda value: not value)
    pending_relations: list[tuple[int, int, int]] = Field(default_factory=list, exclude_if=lambda value: not value)
    settled_waits: list[dict] = Field(default_factory=list, exclude_if=lambda value: not value)
    fact_waits: list[dict] = Field(default_factory=list, exclude_if=lambda value: not value)
    pending_events: list[dict] = Field(default_factory=list, exclude_if=lambda value: not value)
    stages: list[dict] = Field(default_factory=list, exclude_if=lambda value: not value)
    correction_stop: str | None = Field(default=None, exclude_if=lambda value: value is None)

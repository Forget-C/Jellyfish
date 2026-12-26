"""一次性导演任务只允许通过无参数工具读取服务器裁定的正式范围。"""
import json
from pathlib import Path
from typing import Literal

from langchain_core.messages import HumanMessage, SystemMessage
from langchain_core.tools import tool
from langchain_core.utils.function_calling import convert_to_openai_tool
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from app.schemas.studio.shooting_plans import ObjectProposal, BlockingDecision, EditingDecision, SoundDecision
from app.services.directing.errors import DirectingOutputError
from app.services.generation_canvas.assistant_skills import skill_catalog


LABELS = {'objects': '制作对象补查', 'editing': '剪辑', 'blocking': '走位', 'performance': '表演', 'camera': '摄影', 'art': '美术', 'sound': '声音', 'direction': '导演'}


CameraMethod = Literal['raise', 'lower', 'shift', 'crop', 'move', 'focus', 'angle', 'light', 'lens', 'staging']


class DirectionScope(BaseModel):
    """不携带原文、未采纳记录或完整的身份依据。"""
    objects: dict | None = Field(None, exclude_if=lambda value: value is None)
    target: str
    excluded: list[CameraMethod] = Field(default_factory=list, exclude_if=lambda value: not value)
    problem_excerpt: str = Field('', exclude_if=lambda value: not value)
    problem: str = Field('', exclude_if=lambda value: not value)
    suggestion: str = Field(default='', max_length=2000)
    redo: bool = False
    blocking: dict | None = Field(None, exclude_if=lambda value: value is None)
    performance: dict | None = Field(None, exclude_if=lambda value: value is None)
    editing: bool = Field(False, exclude_if=lambda value: not value)
    sound: bool = Field(False, exclude_if=lambda value: not value)
    camera: dict | None = Field(None, exclude_if=lambda value: value is None)
    art: dict | None = Field(None, exclude_if=lambda value: value is None)
    scenes: list[dict]
    requirements: dict
    script_requirements: str
    statement: str
    decisions: dict[str, str]
    split: bool = Field(False, exclude_if=lambda value: not value)

    parts: dict[str, 'DirectionScope'] = Field(default_factory=dict, exclude_if=lambda value: not value)

    def profession(self):
        """单项授权的专业同时用于执行和回执定位。"""
        return next((key for key in ('objects', 'blocking', 'editing', 'performance', 'sound', 'camera', 'art')
                     if getattr(self, key)), 'direction')


class Decision(BaseModel):
    model_config = ConfigDict(extra='forbid')
    target: str
    status: Literal['candidate', 'blocked', 'unnecessary']
    blocking: BlockingDecision | None = Field(None, exclude_if=lambda value: value is None)
    editing: EditingDecision | None = Field(None, exclude_if=lambda value: value is None)
    story_change: str = Field('', exclude_if=lambda value: not value)
    sound: SoundDecision | None = Field(None, exclude_if=lambda value: value is None)
    alternatives: list[str] = Field(default_factory=list)
    excerpt: str = Field(pattern=r'\S')
    text: str = Field(pattern=r'\S')


class CameraCoordination(BaseModel):
    """只描述观察关系与摄影处理，不接受走位或空间写入。"""
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    gaze: str = Field(min_length=1)
    movement: str = Field(min_length=1)
    axis: str = Field(min_length=1)
    visibility: str = Field(min_length=1)


class CameraProposal(Decision):
    coordination: CameraCoordination | None = None
    attempts: str = ''
    excluded: list[CameraMethod] = Field(default_factory=list)

    def decision(self):
        """将核对内容纳入同一份可比较、可采用的摄影文字。"""
        result = DirectionResult.model_validate(self.model_dump(exclude={'coordination', 'attempts'}))
        review = self.coordination
        attempts = self.attempts.strip()
        if (result.status == 'blocked') != bool(attempts) or bool(attempts) != bool(self.excluded):
            raise DirectingOutputError('摄影受阻须说明已试处理')
        if attempts:
            result.text = f'{result.text.strip()}。已试处理：{attempts}'
        if (result.status == 'candidate') != bool(review):
            raise DirectingOutputError('请先核对摄影与已采用走位')
        if review:
            result.text = (f'{result.text.strip()}\n视线：{review.gaze}\n进出画与运动：{review.movement}'
                           f'\n轴线：{review.axis}\n遮挡处理：{review.visibility}')
        return result


class Tradeoff(BaseModel):
    """这些意见只在核对时展示，不进入任何专业的正式决定。"""
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True, str_min_length=1)
    method: CameraMethod
    item: str
    evidence: str
    requires: list[Literal['story', 'reveal', 'cast', 'manual', 'cost']]
    staging: str
    director: str
    impact: str
    alternative: str
    recommendation: str


class Consultation(BaseModel):
    model_config = ConfigDict(extra='forbid')
    review: Tradeoff
    camera: CameraProposal


class RevealReview(BaseModel):
    """核对结论随任务保留，不写入正式设计和故事事实。"""
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True, str_min_length=1)
    conflict: str
    risk: str
    hint: str
    reference: str
    impact: str
    requires: list[Literal['story', 'reveal', 'manual']]


class RevealProposal(BaseModel):
    model_config = ConfigDict(extra='forbid')
    reveal: RevealReview
    camera: dict


class ObjectReply(BaseModel, extra="forbid"):
    target: str
    proposals: list[ObjectProposal] = Field(max_length=12)


class DirectionResult(Decision):
    proposals: list[ObjectProposal] = Field(default_factory=list, exclude_if=lambda value: not value)
    excluded: list[CameraMethod] = Field(default_factory=list, exclude_if=lambda value: not value)
    reveal: RevealReview | None = Field(None, exclude_if=lambda value: value is None)
    review: Tradeoff | None = Field(None, exclude_if=lambda value: value is None)
    parts: dict[str, dict] = Field(default_factory=dict, exclude_if=lambda value: not value)


def _ask(llm, scope, subjects, candidate=None):
    """一次查证后只允许提交本次判断。查证和最终提交均消耗同一任务的额度。"""
    @tool
    def read_direction_scope() -> str:
        """读取此次授权的正式正文、相关决定与方案要求。"""
        llm.tool()
        if scope.objects:
            return scope.model_dump_json(include={'target', 'objects'})
        if scope.problem:
            evidence = scope.model_dump(include={'target', 'suggestion', 'problem', 'excluded', 'scenes', 'requirements',
                                                 'script_requirements', 'statement', 'decisions'})
            evidence.update({key: scope.camera[key] for key in ('blocking', 'space', 'previous', 'environment')
                             if key in scope.camera})
            return json.dumps(evidence, ensure_ascii=False)
        if scope.parts:
            return scope.model_dump_json(include={'parts'})
        if candidate:
            return json.dumps(dict(scope.model_dump(), candidate={'art': candidate}), ensure_ascii=False)
        return scope.model_dump_json()

    catalog = skill_catalog(Path(__file__).with_name('skills'))
    subject = '、'.join(LABELS[key] for key in subjects)
    instructions = [key + '：' + catalog['plan-' + key].instructions() for key in subjects]
    if scope.problem:
        instructions.append('本次只核对 problem 中的摄影矛盾，不重复已试办法。以上技能按职责提供意见，'
                            '统一改用以下 JSON 输出。review.item 为受影响的走位条目 id，camera.excerpt 引用同一条。'
                            'review.evidence 逐字引用该条走位的 continuity 或 trigger。review.method 按 excluded 的分类标注推荐处理。'
                            'review 内 staging 为调度建议，director 为导演统筹，'
                            'impact 为改变建议或保留现状的影响，alternative 为其他办法及代价，recommendation 为推荐及原因。'
                            'review.requires 列出采用候选须先改动的条件，剧情 story、揭示 reveal、演员 cast、人工决定 manual 或费用 cost，'
                            '无此依赖时给空数组。共同取舍只问一次，不追问依赖项。camera 按有走位的摄影格式提交独立候选，'
                            '仅可调整摄影，须保留行动、站位、剧情、揭示、选角和既定要求。'
                            '若必须改动上述条件或扩大费用，只交 blocked 和已试办法，交创作者核对。')
    if candidate:
        instructions.append('candidate.art 是同次协作的美术候选，尚未采用。仅供协调，不能当成正式决定。'
                            '只交付独立成立的方向，依赖未决内容请用 blocked。')
    if scope.parts:
        instructions.append('以上职责共用一次查阅。parts 按职责分列授权资料。只返回一个对象，以职责为键，'
                            '每个值按该职责的单项格式提交，仅提交独立成立的决定。依赖未决内容请用 blocked。')
    messages = [SystemMessage(content='\n'.join(instructions)), HumanMessage(content=f'请完成本次{subject}决定。')]
    tools = [convert_to_openai_tool(read_direction_scope)]
    request = llm.invoke(messages, tools=tools)
    if request.invalid_tool_calls or len(request.tool_calls) != 1:
        raise DirectingOutputError(f'未按授权查阅{subject}依据')
    call = request.tool_calls[0]
    if call['name'] != read_direction_scope.name or call['args'] or not call.get('id'):
        raise DirectingOutputError(f'{subject}查阅超出授权范围')
    reply = llm.invoke([*messages, request, read_direction_scope.invoke(call)], tools=tools)
    if scope.problem and reply.tool_calls:
        # 协调授权只覆盖查阅和提交。即使模型再次请求相同工具，也不再执行或向模型确认。
        return None
    if reply.tool_calls or reply.invalid_tool_calls or reply.response_metadata.get('finish_reason') not in (None, 'stop'):
        raise DirectingOutputError(f'{subject}决定未完整提交')
    return reply.text


def direct(llm, scope: DirectionScope) -> DirectionResult:
    """组合工作共享一次查阅，各职责仍分别校验原位置和依据。"""
    if scope.objects:
        try:
            reply = ObjectReply.model_validate_json(_ask(llm, scope, ['objects']))
        except ValidationError as exc:
            raise DirectingOutputError('补查只能提交本条制作建议') from exc
        data = scope.objects
        if reply.target != scope.target:
            raise DirectingOutputError('补查位置不符')
        accepted = []
        seen = set()
        for row in reply.proposals:
            obj = data['choices'].get(row.object_id)
            if row.object_id and (not obj or obj.get('choice')):
                raise DirectingOutputError('不能调整已决定或其他位置的制作对象')
            if row.variation:
                if (data['question'] != 'appearance' or not obj or obj.get('variation')
                        or row.name != obj['name']):
                    raise DirectingOutputError('不能覆盖现有形象或改变对象')
            elif (row.name not in data['text'] or data['question'] == 'appearance'
                  or (row.object_id and data['question'] != 'group')):
                raise DirectingOutputError('制作建议超出本次疑点')
            elif row.name in data['reserved']:
                continue
            key = row.object_id if row.variation else row.name
            if key not in seen:
                accepted.append(row)
                seen.add(key)
        return DirectionResult(target=scope.target, status='candidate' if accepted else 'unnecessary',
                               excerpt=data['text'], text='请核对制作建议' if accepted else '无需补充', proposals=accepted)
    return _design(llm, scope)


def _design(llm, scope):
    """按导演与各专业的既有审批方式提交设计候选。"""
    if scope.problem:
        content = _ask(llm, scope, ['blocking', 'direction', 'camera'])
        if content is None:
            return DirectionResult(target=scope.target, status='blocked', excerpt=scope.problem_excerpt,
                                   excluded=scope.excluded,
                                   text=f'协调请求已达上限。{scope.problem}。请补充新依据后再授权')
        try:
            advice = Consultation.model_validate_json(content)
        except ValidationError as exc:
            raise DirectingOutputError('请分别提交协调意见与本场摄影处理') from exc
        result = _validate(scope, 'camera', advice.camera.model_dump_json())
        review = advice.review
        result.excluded = list(dict.fromkeys([*scope.excluded, *result.excluded]))
        staging = scope.camera['blocking'].get(review.item, {})
        # 以正式走位及对应条目锚定影响范围，不能靠改写建议或改换职责制造进展。
        if (review.evidence not in (staging.get('continuity'), staging.get('trigger'))
                or not any(item['id'] == review.item and item['text'] == result.excerpt
                           for scene in scope.scenes for item in scene['items'])):
            result.status = 'blocked'
            result.text = f'未核实受影响的走位。{scope.problem}。请补充对应条目依据后再协调'
            return result
        if review.method in scope.excluded:
            result.status = 'blocked'
            result.text = f'该拍法已排除。{scope.problem}。请补充新依据或调整限制后再协调'
            return result
        # 即使摄影同时提交了候选，涉及上游或额外授权的决定也只允许查阅。
        if advice.review.requires:
            result.status = 'blocked'
            result.text = '请先核对共同决定或追加授权'
        result.review = advice.review
        return result
    proposals = {}
    if scope.parts and not scope.split:
        try:
            proposals = json.loads(_ask(llm, scope, scope.parts))
        except json.JSONDecodeError as exc:
            raise DirectingOutputError('组合设计格式不完整') from exc
        if not isinstance(proposals, dict) or proposals.keys() - scope.parts.keys():
            raise DirectingOutputError('组合设计超出授权范围')
    if scope.parts:
        parts = {}
        # 数据库 JSON 键顺序不代表依赖顺序。
        for key in ('art', 'camera', 'sound'):
            if key not in scope.parts:
                continue
            part = scope.parts[key]
            try:
                # 同次拆分只有摄影可参考已校验的美术候选。候选不进入正式输入快照。
                art = parts.get('art') if key == 'camera' else None
                candidate = art if art and art['status'] == 'candidate' else None
                content = _ask(llm, part, [key], candidate) if scope.split else json.dumps(proposals.get(key))
                parts[key] = _validate(part, key, content).model_dump()
            except DirectingOutputError as exc:
                parts[key] = dict(status='failed', target=part.target, text=str(exc))
        status = 'candidate' if any(row['status'] == 'candidate' for row in parts.values()) else 'blocked'
        if all(row['status'] == 'unnecessary' for row in parts.values()):
            status = 'unnecessary'
        return DirectionResult(target=scope.target, status=status, text='分项核对',
                               excerpt=scope.scenes[0]['items'][0]['text'], parts=parts)
    key = scope.profession()
    content = _ask(llm, scope, [key])
    check = None
    if scope.camera and 'reveal' in scope.camera:
        try:
            check = RevealProposal.model_validate_json(content)
        except ValidationError as exc:
            raise DirectingOutputError('请分别提交揭示核对与本场摄影处理') from exc
        content = json.dumps(check.camera)
    result = _validate(scope, key, content)
    if check:
        # 即使同时提供了摄影候选，依赖剧情或人工取舍时也不能采用。
        if check.reveal.requires:
            result.status = 'blocked'
            result.text = '请先核对剧情、揭示或人工决定'
        result.reveal = check.reveal
    return result


def _validate(scope, key, content):
    subject = LABELS[key]
    try:
        if scope.camera and scope.camera.get('blocking'):
            result = CameraProposal.model_validate_json(content).decision()
        else:
            result = Decision.model_validate_json(content)
    except ValidationError as exc:
        raise DirectingOutputError(f'{subject}决定格式不完整') from exc
    options = [result.text.strip(), *(text.strip() for text in result.alternatives)]
    if bool(scope.blocking and result.status == 'candidate') != (result.blocking is not None):
        raise DirectingOutputError('走位候选与本次授权不符')
    if result.blocking:
        positions = scope.blocking['positions']
        if (result.blocking.outcome == 'caught' and not scope.blocking.get('space', {}).get('passage')
                and any(move.needs_passage for move in result.blocking.moves)):
            result.blocking.outcome = 'pending'
        if result.text != result.blocking.trigger or result.alternatives or any(
                positions.get(move.participant) not in ('', move.start) for move in result.blocking.moves):
            raise DirectingOutputError('走位须遵守本条在场人物与指定位置')
    if (scope.editing and result.status == 'candidate') != (result.editing is not None):
        raise DirectingOutputError('剪辑候选与本次授权不符')
    if result.story_change and (not result.editing or not result.story_change.strip()):
        raise DirectingOutputError('请单独说明剪辑涉及的剧情变化')
    if scope.editing and (result.alternatives or (result.editing and result.text != result.editing.coverage)):
        raise DirectingOutputError('仅可提交一份一致的剪辑决定')
    if (scope.sound and result.status == 'candidate') != (result.sound is not None):
        raise DirectingOutputError('声音候选与本次授权不符')
    if scope.sound and (result.alternatives or (result.sound and result.text != result.sound.layers)):
        raise DirectingOutputError('仅可提交一份一致的声音决定')
    if (scope.camera or scope.art) and result.alternatives:
        raise DirectingOutputError(f'本次仅允许一份本场{subject}决定')
    if '' in options or len(set(options)) != len(options) or (result.alternatives and result.status != 'candidate'):
        raise DirectingOutputError(f'{subject}备选须为不同的有效决定')
    if result.target != scope.target or not any(
            item['text'] == result.excerpt and (
                not scope.performance or any(person['id'] == scope.target for person in item['participants']))
            for scene in scope.scenes for item in scene['items']):
        raise DirectingOutputError(f'{subject}决定与本次范围或依据不符')
    if scope.camera and result.status == 'candidate':
        # 模型可能省略技术要求。随候选保留创作者原话，不换算单位或填入默认值。
        instruction = scope.requirements.get('cinematography_requirements', '').strip()
        if instruction and instruction not in result.text:
            result.text = f'{result.text.strip()}\n摄影要求：{instruction}'
    return DirectionResult(**result.model_dump())

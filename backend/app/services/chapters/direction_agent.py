"""一次性导演任务只允许通过无参数工具读取服务器裁定的正式范围。"""
import json
from concurrent.futures import ThreadPoolExecutor
from contextlib import nullcontext
from contextvars import copy_context
from pathlib import Path
from typing import Literal

from httpx import HTTPStatusError, TransportError
from langchain_core.messages import HumanMessage, SystemMessage
from langchain_core.tools import tool
from langchain_core.utils.function_calling import convert_to_openai_tool
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from app.output_tracing import design_result
from app.schemas.studio.shooting_plans import ObjectProposal, BlockingDecision, EditingDecision, SoundDecision
from app.services.chapters.storyboard_draft import DraftReview, DraftShot, generate_draft
from app.services.directing.errors import DirectingOutputError, InterruptedDirection
from app.services.directing.task_budget import BudgetedModel
from app.services.generation_canvas.assistant_skills import skill_catalog


LABELS = {'storyboard': '分镜草案', 'objects': '制作对象补查', 'editing': '剪辑', 'blocking': '走位', 'performance': '表演', 'camera': '摄影', 'art': '美术', 'sound': '声音', 'direction': '导演'}


CameraMethod = Literal['raise', 'lower', 'shift', 'crop', 'move', 'focus', 'angle', 'light', 'lens', 'staging']


class DirectionScope(BaseModel):
    """不携带原文、未采纳记录或完整的身份依据。"""
    storyboard: dict | None = Field(None, exclude_if=lambda value: value is None)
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

    def storyboard_mode(self):
        """按原快照识别任务，执行前拒绝混合授权或缺少对应输入的模式。"""
        board = self.storyboard
        modes = [key for key in ('prompt_review', 'writing', 'structure') if key in board]
        if len(modes) > 1:
            raise DirectingOutputError('请单独授权一种分镜任务')
        mode = modes[0] if modes else 'draft'
        required = {
            'prompt_review': ('prompt_review', 'original'),
            'writing': ('writing', 'original'),
            'structure': ('structure', 'shots', 'design'),
            'draft': ('design',),
        }
        if not all(board.get(key) for key in required[mode]):
            raise DirectingOutputError('分镜任务缺少必要依据')
        if 'inspection' in board:
            inspection = board['inspection']
            fields = ('correction',) if mode == 'prompt_review' else ('focus', 'coverage', 'shots')
            if mode not in ('draft', 'prompt_review') or not all(inspection.get(key) for key in fields):
                raise DirectingOutputError('请核对分镜审查范围')
        return mode

    def profession(self):
        """单项授权的专业同时用于执行和回执定位。"""
        return next((key for key in ('storyboard', 'objects', 'blocking', 'editing', 'performance', 'sound', 'camera', 'art')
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
    prompt_review: list[dict] | None = Field(None, exclude_if=lambda value: value is None)
    writing: dict | None = Field(None, exclude_if=lambda value: value is None)
    structure: dict | None = Field(None, exclude_if=lambda value: value is None)
    draft_review: DraftReview | None = Field(None, exclude_if=lambda value: value is None)
    draft_coverage: list[str] = Field(default_factory=list, exclude_if=lambda value: not value)
    shots: list[DraftShot] = Field(default_factory=list, exclude_if=lambda value: not value)
    proposals: list[ObjectProposal] = Field(default_factory=list, exclude_if=lambda value: not value)
    excluded: list[CameraMethod] = Field(default_factory=list, exclude_if=lambda value: not value)
    reveal: RevealReview | None = Field(None, exclude_if=lambda value: value is None)
    review: Tradeoff | None = Field(None, exclude_if=lambda value: value is None)
    parts: dict[str, dict] = Field(default_factory=dict, exclude_if=lambda value: not value)


def _ask(llm, scope, subjects, candidate=None):
    """一次查证后只允许提交本次判断。查证和最终提交均消耗同一任务的额度。"""
    budget = llm.budget if isinstance(llm, BudgetedModel) else None

    @tool
    def read_direction_scope() -> str:
        """读取此次授权的正式正文、相关决定与方案要求。"""
        # 反馈之后的模型回包已保存时，只重建冻结输入供 recover 核对。
        if not budget or not budget.recovering:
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
    # 一个共享回执只能有一个在途请求，查阅与反馈一起占用，避免被其他专业抢走提交额度。
    with llm.tool_lock if budget else nullcontext():
        # 每个专业必须查阅一次并提交一次。已收回包按原输入核对，不再次申请额度。
        if budget and not budget.recovering:
            if any(stage['unavailable'] for stage in budget.usage.get('stages', {}).values()):
                raise DirectingOutputError('在途模型请求用量待核实，请先核对原请求')
            if budget.usage['tools'] >= budget.task_limits['tools']:
                raise DirectingOutputError('任务工具次数已达上限')
            if budget.requests - budget.usage['requests'] < 2:
                raise DirectingOutputError('剩余请求不足以查阅和提交')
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
    if scope.storyboard is not None:
        mode = scope.storyboard_mode()
        if mode == "prompt_review":
            from app.services.chapters.prompt_review import review_prompts
            return review_prompts(llm, scope)
        if mode == "writing":
            from app.services.chapters.plan_writing import write_candidate
            return write_candidate(llm, scope)
        if mode == "structure":
            from app.services.chapters.storyboard_draft import generate_structure
            proposal = generate_structure(llm, scope)
            return DirectionResult(target=scope.target, status="candidate", excerpt=scope.scenes[0]["items"][0]["text"],
                                   text="分镜结构建议", structure=proposal)
        shots, coverage, draft_review = generate_draft(llm, scope)
        return DirectionResult(target=scope.target, status='candidate', excerpt=scope.scenes[0]['items'][0]['text'],
                               text='已保存分镜审查' if scope.storyboard.get('inspection') else '分镜草案待审',
                               shots=shots, draft_coverage=coverage, draft_review=draft_review)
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
    result = _design(llm, scope)
    if not scope.parts:
        design_result(scope, result)
    return result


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
        interrupted = None

        def decide(key):
            nonlocal interrupted
            part = scope.parts[key]
            if interrupted:
                return dict(status='blocked', target=part.target, text='前一请求已中断，未继续发送')
            try:
                # 同次拆分只有摄影可参考已校验的美术候选。
                art = parts.get('art') if key == 'camera' else None
                candidate = art if art and art['status'] == 'candidate' else None
                content = _ask(llm, part, [key], candidate) if scope.split else json.dumps(proposals.get(key))
                return _validate(part, key, content).model_dump()
            except DirectingOutputError as exc:
                return dict(status='failed', target=part.target, text=str(exc))
            except (ConnectionError, TransportError, HTTPStatusError) as exc:
                if not any(item['status'] == 'candidate' for item in parts.values()):
                    raise
                rejected = isinstance(exc, HTTPStatusError) and 400 <= exc.response.status_code < 500 and exc.response.status_code != 408
                interrupted = InterruptedDirection(rejected)
                return dict(status='failed', target=part.target, text=str(interrupted))

        if 'art' in scope.parts:
            parts['art'] = decide('art')
        if scope.split and {'camera', 'sound'} <= scope.parts.keys() and isinstance(llm, BudgetedModel):
            # 声音独立准备工具和 Skill。沿用摄影优先的回执顺序，恢复时也能逐次匹配原输入。
            with ThreadPoolExecutor(max_workers=1) as pool:
                with llm.tool_lock:
                    sound = pool.submit(copy_context().run, decide, 'sound')
                    parts['camera'] = decide('camera')
                parts['sound'] = sound.result()
        else:
            for key in ('camera', 'sound'):
                if key in scope.parts:
                    parts[key] = decide(key)
        status = 'candidate' if any(row['status'] == 'candidate' for row in parts.values()) else 'blocked'
        if all(row['status'] == 'unnecessary' for row in parts.values()):
            status = 'unnecessary'
        result = DirectionResult(target=scope.target, status=status, text='分项核对',
                                 excerpt=scope.scenes[0]['items'][0]['text'], parts=parts)
        if interrupted:
            interrupted.result = result.model_dump()
            raise interrupted
        return result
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

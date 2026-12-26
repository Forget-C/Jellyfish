"""一次性导演任务只允许通过无参数工具读取服务器裁定的正式范围。"""
from pathlib import Path
from typing import Literal

from langchain_core.messages import HumanMessage, SystemMessage
from langchain_core.tools import tool
from langchain_core.utils.function_calling import convert_to_openai_tool
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from app.schemas.studio.shooting_plans import EditingDecision, SoundDecision
from app.services.directing.errors import DirectingOutputError
from app.services.generation_canvas.assistant_skills import skill_catalog


class DirectionScope(BaseModel):
    """不携带原文、未采纳记录或完整的身份依据。"""
    target: str
    suggestion: str = Field(default='', max_length=2000)
    redo: bool = False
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


class DirectionResult(BaseModel):
    model_config = ConfigDict(extra='forbid')
    target: str
    status: Literal['candidate', 'blocked', 'unnecessary']
    editing: EditingDecision | None = Field(None, exclude_if=lambda value: value is None)
    story_change: str = Field('', exclude_if=lambda value: not value)
    sound: SoundDecision | None = Field(None, exclude_if=lambda value: value is None)
    alternatives: list[str] = Field(default_factory=list)
    excerpt: str = Field(pattern=r'\S')
    text: str = Field(pattern=r'\S')


def direct(llm, scope: DirectionScope) -> DirectionResult:
    """一次查证后只允许提交本次判断。查证和最终提交均消耗同一任务的额度。"""
    @tool
    def read_direction_scope() -> str:
        """读取此次授权的正式正文、相关决定与方案要求。"""
        llm.tool()
        return scope.model_dump_json()

    if scope.performance:
        name, subject = 'plan-performance', '表演'
    elif scope.editing:
        name, subject = 'plan-editing', '剪辑'
    elif scope.sound:
        name, subject = 'plan-sound', '声音'
    elif scope.camera:
        name, subject = 'plan-camera', '摄影'
    elif scope.art:
        name, subject = 'plan-art', '美术与环境'
    else:
        name, subject = 'plan-direction', '导演'
    skill = skill_catalog(Path(__file__).with_name('skills'))[name]
    messages = [SystemMessage(content=skill.instructions()), HumanMessage(content=f'请完成本次{subject}决定。')]
    tools = [convert_to_openai_tool(read_direction_scope)]
    request = llm.invoke(messages, tools=tools)
    if request.invalid_tool_calls or len(request.tool_calls) != 1:
        raise DirectingOutputError(f'未按授权查阅{subject}依据')
    call = request.tool_calls[0]
    if call['name'] != read_direction_scope.name or call['args'] or not call.get('id'):
        raise DirectingOutputError(f'{subject}查阅超出授权范围')
    reply = llm.invoke([*messages, request, read_direction_scope.invoke(call)], tools=tools)
    if reply.tool_calls or reply.invalid_tool_calls or reply.response_metadata.get('finish_reason') not in (None, 'stop'):
        raise DirectingOutputError(f'{subject}决定未完整提交')
    try:
        result = DirectionResult.model_validate_json(reply.text)
    except ValidationError as exc:
        raise DirectingOutputError(f'{subject}决定格式不完整') from exc
    options = [result.text.strip(), *(text.strip() for text in result.alternatives)]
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
    return result

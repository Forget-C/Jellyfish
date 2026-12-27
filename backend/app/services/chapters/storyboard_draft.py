"""单场分镜只提交待审稿，不能通过专业决定写入正式方案。"""
from pathlib import Path

from langchain.agents.middleware import ModelResponse, wrap_model_call
from langchain_core.messages import HumanMessage, SystemMessage, ToolMessage
from langchain_core.tools import tool
from langchain_core.utils.function_calling import convert_to_openai_tool
from pydantic import BaseModel, Field, ValidationError

from app.schemas.studio.shot_content import ShotContent
from app.services.chat.harness import build_chat_agent
from app.services.directing.errors import DirectingOutputError
from app.services.generation_canvas.assistant_skills import skill_catalog


class DraftShot(ShotContent):
    """未采用镜头仅使用本场条目引用，模型不能指定正式镜头编号。"""
    item_ids: list[str] = Field(min_length=1)


class Draft(BaseModel, extra='forbid'):
    shots: list[DraftShot] = Field(min_length=1)


def generate_draft(llm, scope):
    """Deep Agent 限定一次只读查阅和一次提交，共用方案 Worker 的外发及恢复控制。"""
    @tool
    def read_direction_scope() -> str:
        """读取本场正式剧本和已采用的专业设计。"""
        if not llm.budget.recovering:
            llm.tool(value='evidence')
        return scope.model_dump_json()

    skill = skill_catalog(Path(__file__).with_name('skills'))['plan-storyboard']
    prompt = SystemMessage(content=skill.instructions())
    tools = [convert_to_openai_tool(read_direction_scope)]

    @wrap_model_call
    def decide(request, _handler):
        reading = len(request.messages) == 1
        if not reading and (len(request.messages) != 3 or not isinstance(request.messages[-1], ToolMessage)
                            or request.messages[-1].content != scope.model_dump_json()):
            raise DirectingOutputError('未读到本场分镜依据')
        reply = llm.invoke([prompt, *request.messages], tools=tools)
        expected = 'tool_calls' if reading else 'stop'
        if reply.invalid_tool_calls or reply.response_metadata.get('finish_reason', expected) != expected:
            raise DirectingOutputError('分镜提交不完整')
        if reading:
            if len(reply.tool_calls) != 1:
                raise DirectingOutputError('须查阅一次本场依据')
            call = reply.tool_calls[0]
            if call['name'] != read_direction_scope.name or call['args'] or not call.get('id'):
                raise DirectingOutputError('分镜查阅超出授权范围')
        elif reply.tool_calls:
            raise DirectingOutputError('查阅后仅可提交本场分镜')
        return ModelResponse(result=[reply])

    agent = build_chat_agent(llm.model, tools=[read_direction_scope], middleware=[decide], system_prompt=prompt.content)
    reply = agent.invoke({'messages': [HumanMessage(content='请完成本场文字分镜草案。')]})['messages'][-1]
    try:
        draft = Draft.model_validate_json(reply.text)
    except ValidationError as exc:
        raise DirectingOutputError('分镜草案格式无效') from exc
    allowed = {item['id'] for item in scope.scenes[0]['items']}
    for shot in draft.shots:
        if len(set(shot.item_ids)) != len(shot.item_ids) or not allowed.issuperset(shot.item_ids):
            raise DirectingOutputError('请只引用本场有效条目')
    return draft.shots

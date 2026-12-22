"""受控事件专项。仅使用原文业务能力，沿用 Worker 的同步计量模型。"""
from pathlib import Path

from langchain.agents.middleware import ModelResponse, wrap_model_call
from langchain_core.messages import SystemMessage
from langchain_core.tools import tool
from langchain_core.utils.function_calling import convert_to_openai_tool
from pydantic import BaseModel, ConfigDict

from app.services.chapters.source_evidence import Evidence
from app.services.chat.harness import build_chat_agent
from app.services.directing.errors import DirectingOutputError
from app.services.generation_canvas.assistant_skills import skill_catalog


class SearchArgs(BaseModel):
    """禁止通过额外定位参数切换项目或扩展范围。"""
    model_config = ConfigDict(extra='forbid', strict=True)
    query: str = ''
    reference: str = ''
    offset: int = 0


def run_source_agent(llm, messages, inputs, left, right):
    """共享图负责工具回合。每次发送都通过原有模型的准入、计量和恢复。"""
    skills = skill_catalog(Path(__file__).with_name('skills'))
    optional = skills['counter-evidence']

    @tool(description=optional.description)
    def load_source_method() -> str:
        llm.tool()
        return optional.instructions()

    evidence = Evidence(inputs)
    if any(not left <= a < b <= right for a, b in evidence.spans):
        raise DirectingOutputError('查证范围无效')

    @tool(args_schema=SearchArgs, description='offset 从 next_offset 续查。按 query 在授权原文逐字查证，返回全章起止位置（右端不含）与上下文，或仅给 reference 回读本次依据。')
    def search_source(query: str = '', reference: str = '', offset: int = 0) -> dict:
        llm.tool()
        return evidence.query(query, reference, offset)

    def denied(_error):
        llm.tool()
        return '{"status":"无权访问或参数无效"}'

    search_source.handle_validation_error = denied

    tools = [load_source_method, search_source]
    schemas = [convert_to_openai_tool(t) for t in tools]
    system = SystemMessage(content=messages[0].content + '\n' + skills['event-reading'].instructions())

    @wrap_model_call
    def decide(request, _handler):
        # 不将 Deep Agents 默认文件、委派等能力或其系统说明交给原文任务。
        response = llm.invoke([system, *request.messages], tools=schemas)
        if response.response_metadata.get('finish_reason') in ('length', 'max_tokens', 'max_output_tokens'):
            raise DirectingOutputError('原文分析输出被截断，未能完成核对')
        if response.invalid_tool_calls or any(call['name'] not in {t.name for t in tools}
                                              for call in response.tool_calls):
            raise DirectingOutputError('原文分析工具不可用')
        return ModelResponse(result=[response])

    agent = build_chat_agent(llm.model, tools=tools, middleware=[decide], system_prompt=system.content)
    return agent.invoke({'messages': messages[1:]})['messages'][-1]

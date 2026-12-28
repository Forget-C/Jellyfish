"""Shared Deep Agents loop with scene-provided tools, policy and progress sink."""
from datetime import UTC, datetime
from time import monotonic

from deepagents import create_deep_agent
from langchain.agents.middleware import wrap_tool_call
from langgraph.errors import GraphInterrupt


def build_chat_agent(model, *, tools, middleware, system_prompt, checkpointer=None, on_tool=None, tool_control_flow=(),
                     budget=None, tool_result_middleware=None):
    """Apply result middleware before announcing that a tool has completed."""
    layers = [budget.model_middleware()] if budget else []
    from app.tool_tracing import observe_tools
    observe_tools(layers)
    layers.extend(middleware)
    if on_tool is not None:
        @wrap_tool_call
        async def observe_tool(request, handler):
            call = request.tool_call
            identity = {'id': call['id'], 'name': call['name'], 'started_at': datetime.now(UTC)}
            await on_tool(**identity, state='started')
            start = monotonic()
            try:
                response = await handler(request)
            except GraphInterrupt:
                await on_tool(**identity, state='paused', duration_ms=round((monotonic() - start) * 1000))
                raise
            except tool_control_flow:
                raise
            except Exception:
                await on_tool(**identity, state='failed', duration_ms=round((monotonic() - start) * 1000))
                raise
            state = 'failed' if getattr(response, 'status', None) == 'error' else 'completed'
            await on_tool(**identity, state=state, duration_ms=round((monotonic() - start) * 1000))
            return response
        layers.append(observe_tool)
    if tool_result_middleware is not None:
        layers.append(tool_result_middleware)
    return create_deep_agent(model=model, tools=tools, middleware=layers,
                             system_prompt=system_prompt, checkpointer=checkpointer)

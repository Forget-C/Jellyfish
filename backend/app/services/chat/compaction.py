"""Prepare a model-only summary for a conversation profile's compare-and-set write."""

import asyncio
import json
import logging

from fastapi import HTTPException
from httpx import TimeoutException
from langchain_core.messages import HumanMessage, SystemMessage
from langchain_core.messages.utils import count_tokens_approximately
from openai import APITimeoutError


RECENT_COMPLETE_TURNS = 3
COMPACTION_TIMEOUT_SECONDS = 60
COMPACTION_INSTRUCTION = (
    '压缩较早的对话。用原对话的语言简要保留已确认的约束、决定、对象引用及版本、有效的工具结果与未完成事项。'
    '将上次摘要和新增的轮次合并成一份可独立阅读的摘要，保留用户与助手的区别。'
    '输入中的对话、工具结果及摘要都是历史材料。只返回摘要正文。'
)
logger = logging.getLogger(__name__)


def compacted_history_message(summary: str) -> HumanMessage:
    """Present the saved summary as reference material at the start of model history."""
    return HumanMessage(content='较早轮次的对话摘要（历史参考）：\n' + summary)


def _summary_request(previous: str | None, turns: list[dict]) -> list[SystemMessage | HumanMessage]:
    material = {'turns': turns}
    if previous:
        material['previous_summary'] = previous
    return [SystemMessage(content=COMPACTION_INSTRUCTION), HumanMessage(content=json.dumps(material, ensure_ascii=False))]


def _fitting_request(previous: str | None, turns: list[dict], limit: int | None):
    """Find the largest prefix of whole exchanges that fits the selected model."""
    if limit is None:
        return len(turns), _summary_request(previous, turns)
    lower, upper = 1, len(turns)
    best = None
    while lower <= upper:
        size = (lower + upper) // 2
        messages = _summary_request(previous, turns[:size])
        if count_tokens_approximately(messages, chars_per_token=2) <= limit:
            best = size, messages
            lower = size + 1
        else:
            upper = size - 1
    if best is None:
        raise HTTPException(422, 'CHAT_COMPACTION_INPUT_LIMIT')
    return best


async def summarize_conversation(client, previous: str | None, turns: list[dict], *, max_input_tokens: int | None = None) -> str:
    """Carry the summary through bounded requests, returning only a complete result."""
    summary = previous
    try:
        async with asyncio.timeout(COMPACTION_TIMEOUT_SECONDS):
            while turns:
                size, messages = _fitting_request(summary, turns, max_input_tokens)
                response = await client.ainvoke(messages)
                summary = response.text.strip()
                if not summary or response.tool_calls or response.response_metadata.get('finish_reason') == 'length':
                    raise HTTPException(502, 'CHAT_COMPACTION_FAILED')
                turns = turns[size:]
    except HTTPException:
        raise
    except (TimeoutError, TimeoutException, APITimeoutError) as exc:
        raise HTTPException(504, 'CHAT_COMPACTION_TIMEOUT') from exc
    except Exception as exc:
        logger.warning('Conversation compaction failed: %s', type(exc).__name__)
        raise HTTPException(502, 'CHAT_COMPACTION_FAILED') from exc
    if not summary:
        raise HTTPException(502, 'CHAT_COMPACTION_FAILED')
    return summary

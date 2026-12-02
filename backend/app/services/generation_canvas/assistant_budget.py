"""Bound old dialogue in each assistant model call without trimming the active turn."""

from fastapi import HTTPException
from langchain_core.messages import AIMessage, HumanMessage

from app.services.chat.tool_results import CONTEXT_LIMIT_ERROR, model_input_tokens, model_message_tokens

_REVISION_SUBJECT = '正在修改这条待审批建议：'


class CanvasContextLimit(HTTPException):
    """A stopped model request with any public prose already produced by the turn."""

    def __init__(self):
        super().__init__(422, CONTEXT_LIMIT_ERROR)
        self.partial_reply = ''


def revision_subject(proposal):
    """Mark the existing suggestion as part of an explicit revision request."""
    return AIMessage(content=_REVISION_SUBJECT + str(proposal))


def messages_within_budget(messages, system_message, tools, limit):
    """Keep the current request and tool exchange, then whole recent exchanges."""
    if limit is None:
        return messages
    preserved = next((index for index in range(len(messages) - 1, -1, -1)
                      if isinstance(messages[index], HumanMessage)), 0)
    if (preserved and isinstance(messages[preserved - 1], AIMessage)
            and messages[preserved - 1].text.startswith(_REVISION_SUBJECT)):
        preserved -= 1
    remaining = limit - model_input_tokens(messages[preserved:], system_message, tools)
    if remaining < 0:
        raise CanvasContextLimit()
    cursor, exchange_cost = preserved, 0
    for index in range(preserved - 1, -1, -1):
        message = messages[index]
        exchange_cost += model_message_tokens(message)
        if isinstance(message, HumanMessage):
            remaining -= exchange_cost
            if remaining < 0:
                break
            cursor, exchange_cost = index, 0
    return messages[cursor:]

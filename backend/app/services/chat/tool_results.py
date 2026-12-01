"""Bound individual model-facing tool results before graph persistence."""
import logging
from collections.abc import Callable

from langchain_core.messages import ToolMessage
from langchain_core.messages.utils import count_tokens_approximately


logger = logging.getLogger(__name__)
MAX_TOOL_RESULT_TOKENS = 8000


def tool_result_token_limit(max_input_tokens: int | None) -> int:
    """Reserve most of the known window for the request, history and other results."""
    return (min(MAX_TOOL_RESULT_TOKENS, max(1, max_input_tokens // 4))
            if max_input_tokens is not None else MAX_TOOL_RESULT_TOKENS)


def tool_result_fits(content: str, max_input_tokens: int | None) -> bool:
    """Estimate text consistently with the canvas request budget."""
    cost = count_tokens_approximately([ToolMessage(content=content, tool_call_id='result')], chars_per_token=2)
    return cost <= tool_result_token_limit(max_input_tokens)


def largest_tool_result_fragment(length: int, offset: int, encode: Callable[[int], str], max_input_tokens: int | None,
                                 *, fits_request: Callable[[str], bool] | None = None) -> str | None:
    """Find the longest nonempty encoded page within both result and request limits."""
    low, high = offset + 1, min(length, offset + tool_result_token_limit(max_input_tokens) * 2)
    best = None
    while low <= high:
        end = (low + high) // 2
        fragment = encode(end)
        if tool_result_fits(fragment, max_input_tokens) and (fits_request is None or fits_request(fragment)):
            best, low = fragment, end + 1
        else:
            high = end - 1
    return best


def present_tool_result(raw: str, *, max_input_tokens: int | None, summarize: Callable[[], str],
                        fallback: Callable[[], str]) -> str:
    """Keep ordinary results verbatim, delegating structured summaries and minimal receipts to the tool."""
    if tool_result_fits(raw, max_input_tokens):
        return raw
    try:
        summary = summarize()
        if tool_result_fits(summary, max_input_tokens):
            return summary
    except Exception as error:  # pylint: disable=broad-exception-caught
        logger.warning('Could not prepare structured tool result: %s', type(error).__name__)
    return fallback()

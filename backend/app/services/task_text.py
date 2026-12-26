"""Time- and size-bounded batches of visible model text."""

import asyncio
from collections.abc import AsyncGenerator
from contextlib import aclosing

from langchain_core.messages import BaseMessage

BATCH_SECONDS = 0.15
BATCH_CHARACTERS = 4096


def _visible_text(message: BaseMessage | str) -> str:
    """Accept normal text blocks and ignore reasoning, tools and other content."""
    content = message if isinstance(message, str) else message.content
    if isinstance(content, str):
        return content
    if not isinstance(content, list):
        return ""
    return "".join(block["text"] for block in content if isinstance(block, dict)
                   and block.get("type") == "text" and isinstance(block.get("text"), str))


async def public_text_batches(stream: AsyncGenerator[BaseMessage | str, None]) -> AsyncGenerator[str, None]:
    """Deliver the first text immediately, then flush each size or time bounded batch."""
    loop = asyncio.get_running_loop()
    pieces, buffered_size, deadline = [], 0, None
    first = True
    async with aclosing(stream):
        pending = asyncio.ensure_future(anext(stream, None))
        try:
            while True:
                timeout = max(0, deadline - loop.time()) if deadline is not None else None
                done, _ = await asyncio.wait((pending,), timeout=timeout)
                if not done:
                    yield "".join(pieces)
                    pieces, buffered_size, deadline = [], 0, None
                    continue
                try:
                    message = pending.result()
                except Exception:
                    if pieces:
                        yield "".join(pieces)
                    raise
                if message is None:
                    if pieces:
                        yield "".join(pieces)
                    break
                text = _visible_text(message)
                if text:
                    if first:
                        yield text
                        first = False
                    else:
                        if not pieces:
                            deadline = loop.time() + BATCH_SECONDS
                        pieces.append(text)
                        buffered_size += len(text)
                        if buffered_size >= BATCH_CHARACTERS or loop.time() >= deadline:
                            yield "".join(pieces)
                            pieces, buffered_size, deadline = [], 0, None
                pending = asyncio.ensure_future(anext(stream, None))
        finally:
            if not pending.done():
                pending.cancel()
            await asyncio.gather(pending, return_exceptions=True)

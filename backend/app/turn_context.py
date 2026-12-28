"""Scope the existing laboratory turn identifier to its active reply."""

from contextlib import asynccontextmanager
from contextvars import ContextVar

current_turn = ContextVar("current_turn", default=None)


@asynccontextmanager
async def reply_turn(turn_id):
    token = current_turn.set(turn_id)
    try:
        yield
    finally:
        current_turn.reset(token)

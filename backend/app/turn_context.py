"""Scope the existing laboratory turn identifier to its active reply."""

from contextlib import asynccontextmanager
from contextvars import ContextVar

current_turn = ContextVar("current_turn", default=None)
lab_purpose = ContextVar("lab_purpose", default=None)


@asynccontextmanager
async def reply_turn(turn_id, *, purpose=None):
    token = current_turn.set(turn_id)
    purpose_token = lab_purpose.set(purpose)
    try:
        yield
    finally:
        current_turn.reset(token)
        lab_purpose.reset(purpose_token)

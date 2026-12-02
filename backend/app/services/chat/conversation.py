"""Guard commands against a conversation identity retired by reset."""

from fastapi import HTTPException


def require_conversation_generation(current: int, expected: int | None) -> None:
    """Compare the client generation while the profile holds its admission lock."""
    if expected is not None and current != expected:
        raise HTTPException(409, 'CHAT_CONVERSATION_CHANGED')

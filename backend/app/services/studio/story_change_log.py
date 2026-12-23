"""Serialize high-impact project writes in the caller's transaction."""
from hashlib import sha256
import json

from fastapi import HTTPException
from sqlalchemy import select

from app.models import StoryChange


def fingerprint(data):
    """Bind a proposal to just its dependencies, with stable JSON key order."""
    return sha256(json.dumps(data, sort_keys=True).encode()).hexdigest()


async def replay(graph, operation, command):
    """Take the project lock before reading dependencies or returning any receipt."""
    await graph.project(lock=True)
    prior = await graph.db.scalar(select(StoryChange).where(
        StoryChange.project_id == graph.project_id,
        StoryChange.request_id == str(command.request_id),
    ).with_for_update())
    if not prior:
        return None
    if prior.operation != operation or prior.fingerprint != fingerprint(command.model_dump(mode="json")):
        raise HTTPException(409, "请求标识已用于其他变更")
    return prior.receipt


async def record(graph, operation, command, receipt, restore):
    """Persist once alongside the decisions. The caller owns commit and rollback."""
    graph.db.add(StoryChange(project_id=graph.project_id, operation=operation, request_id=str(command.request_id),
                              fingerprint=fingerprint(command.model_dump(mode="json")),
                              receipt=receipt.model_dump(mode="json"), restore=restore))
    await graph.db.flush()

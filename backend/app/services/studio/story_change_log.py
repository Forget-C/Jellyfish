"""Serialize high-impact project writes in the caller's transaction."""
from hashlib import sha256
import json

from fastapi import HTTPException
from sqlalchemy import select, update

from app.models import StoryChange


UNDO_LIMIT = 30
UNDO_OPERATIONS = ("relations", "merge", "split", "roles", "links")


def undo_candidates(graph):
    """Only operations with an implemented inverse share the project's allowance."""
    return select(StoryChange).where(
        StoryChange.project_id == graph.project_id, StoryChange.operation.in_(UNDO_OPERATIONS),
        StoryChange.restore.is_not(None),
        # Older role edits lacked a verified post-write ownership basis.
        (StoryChange.operation != "roles") | StoryChange.restore["ownership"].is_not(None),
    ).order_by(StoryChange.sequence.desc())


async def expire_undo(graph):
    """Discard only restoration data, under the same project lock as the write."""
    candidates = undo_candidates(graph)
    cutoff = await graph.db.scalar(candidates.with_only_columns(StoryChange.sequence).offset(UNDO_LIMIT).limit(1))
    if cutoff is not None:
        await graph.db.execute(update(StoryChange).where(
            StoryChange.project_id == graph.project_id, StoryChange.sequence <= cutoff,
            StoryChange.operation.in_(UNDO_OPERATIONS), StoryChange.restore.is_not(None),
        ).values(restore=None))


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
    if operation in UNDO_OPERATIONS and restore is not None:
        await expire_undo(graph)

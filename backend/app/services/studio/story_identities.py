"""Read and write explicit creator decisions within one project transaction."""
from collections import defaultdict, deque
from typing import Protocol
from uuid import UUID, uuid4

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Project, StoryDecision
from app.schemas.studio.story_identities import StoryFact, StoryIdentity, StoryList, StoryQuery, StoryWrite


class ProjectStoryGraphReader(Protocol):
    """A reader bound to a single project."""

    async def identities(self, request: StoryQuery) -> StoryList: ...

    async def decision(self, request_id: UUID) -> StoryIdentity: ...


class ProjectStoryGraphWriter(Protocol):
    """Writes participate in the caller's MySQL transaction."""

    async def submit(self, change: StoryWrite) -> StoryIdentity: ...


class ProjectStoryGraph:
    """Use the caller's session and never commit independently."""

    def __init__(self, db: AsyncSession, project_id: str):
        self.db = db
        self.project_id = project_id

    async def project(self, *, lock=False):
        """Resolve the existing studio project before accessing any story data."""
        query = select(Project.id).where(Project.id == self.project_id)
        if await self.db.scalar(query.with_for_update() if lock else query) != self.project_id:
            raise HTTPException(404, "项目不存在")

    async def identities(self, request: StoryQuery) -> StoryList:
        """Only explicit project settings may appear in this list."""
        await self.project()
        identity_id = str(request.identity_id) if request.identity_id else None
        latest = select(StoryDecision.identity_id, func.max(StoryDecision.revision).label("revision")).where(
            StoryDecision.project_id == self.project_id
        ).group_by(StoryDecision.identity_id).subquery()
        query = select(StoryDecision.receipt).where(
            StoryDecision.project_id == self.project_id,
            StoryDecision.identity_id == latest.c.identity_id,
            StoryDecision.revision == latest.c.revision,
        ).order_by(StoryDecision.identity_id)
        if identity_id:
            query = query.where(StoryDecision.identity_id == identity_id)
        items = (await self.db.scalars(query)).all()
        if identity_id and not items:
            raise HTTPException(404, "故事身份不存在")
        return StoryList(project_id=self.project_id, items=items)

    async def decision(self, request_id: UUID) -> StoryIdentity:
        """Return the original setting even after a later edit."""
        await self.project()
        row = await self.db.get(StoryDecision, (self.project_id, str(request_id)))
        if not row:
            raise HTTPException(404, "创作者决定不存在")
        return StoryIdentity.model_validate(row.receipt)

    async def submit(self, change: StoryWrite) -> StoryIdentity:
        """Expand each independent value into a fact with a stable evidence reference."""
        # Lock the existing project even for its first write. Locking reads also
        # see decisions committed after a caller's earlier repeatable-read snapshot.
        await self.project(lock=True)
        decision_id = str(change.request_id)
        prior = await self.db.scalar(select(StoryDecision.receipt).where(
            StoryDecision.project_id == self.project_id, StoryDecision.request_id == decision_id,
        ).with_for_update())
        if prior:
            original = StoryIdentity.model_validate(prior)
            target = original.id if original.revision > 1 else None
            if (original.attributes != change.attributes or original.revision != change.expected_revision + 1
                    or target != (str(change.identity_id) if change.identity_id else None)):
                raise HTTPException(409, "请求标识已用于其他设定")
            return original
        previous = None
        identity_id = str(change.identity_id or uuid4())
        if change.identity_id:
            data = await self.db.scalar(select(StoryDecision.receipt).where(
                StoryDecision.project_id == self.project_id, StoryDecision.identity_id == identity_id,
            ).order_by(StoryDecision.revision.desc()).limit(1).with_for_update())
            if not data:
                raise HTTPException(404, "故事身份不存在")
            previous = StoryIdentity.model_validate(data)
        if change.expected_revision != (previous.revision if previous else 0):
            raise HTTPException(409, "设定已变化，请重新核对")
        receipt = build_receipt(self.project_id, identity_id, change, previous)
        self.db.add(StoryDecision(project_id=self.project_id, request_id=decision_id,
                                  identity_id=identity_id, revision=receipt.revision, receipt=receipt.model_dump()))
        await self.db.flush()
        return receipt


def build_receipt(project_id: str, identity_id: str, change: StoryWrite, previous: StoryIdentity | None):
    """Keep evidence for unchanged values, even if multi-valued fields were reordered."""
    existing = defaultdict(deque)
    for fact in previous.facts if previous else []:
        existing[fact.field, fact.value].append(fact)
    facts = []
    decision_id = str(change.request_id)
    for field, values in {"identity": identity_id, **change.attributes}.items():
        for value in values if isinstance(values, list) else [values]:
            matches = existing[field, value]
            facts.append(matches.popleft() if matches else StoryFact(
                id=str(uuid4()), field=field, value=value, decision_id=decision_id,
            ))
    return StoryIdentity(project_id=project_id, id=identity_id, revision=change.expected_revision + 1,
                         request_id=decision_id, attributes=change.attributes, facts=facts)

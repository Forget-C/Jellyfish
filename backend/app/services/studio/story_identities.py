"""Read and write explicit creator decisions within one project transaction."""
from collections import defaultdict, deque
from typing import Protocol
from uuid import UUID, uuid4

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.schemas.studio.story_search import StorySearchBatch, CandidateResults
from app.services.studio.story_search import candidates
from app.models import Project, StoryDecision
from app.schemas.studio.story_identities import AliasCondition, StoryFact, StoryIdentity, StoryList, StoryQuery, StoryWrite
from app.schemas.studio.story_relations import DirectRelations, RelationWrite, StoryRelation
from app.services.studio.story_relations import direct, write_relation


class ProjectStoryGraphReader(Protocol):
    """A reader bound to a single project."""

    async def identities(self, request: StoryQuery) -> StoryList: ...

    async def search(self, batch: StorySearchBatch) -> CandidateResults: ...
    async def relations(self, identity: UUID) -> DirectRelations: ...

    async def decision(self, request_id: UUID) -> StoryIdentity: ...


class ProjectStoryGraphWriter(Protocol):
    """Writes participate in the caller's MySQL transaction."""

    async def submit(self, change: StoryWrite) -> StoryIdentity: ...

    async def save_relation(self, change: RelationWrite) -> StoryRelation: ...


class ProjectStoryGraph:
    """Use the caller's session and never commit independently."""

    def __init__(self, db: AsyncSession, project_id: str):
        self.db = db
        self.project_id = project_id

    async def relations(self, identity: UUID) -> DirectRelations:
        await self.identities(StoryQuery(identity_id=identity))
        return await direct(self.db, self.project_id, identity)

    async def save_relation(self, change: RelationWrite) -> StoryRelation:
        await self.project(lock=True)
        return await write_relation(self.db, self.project_id, change)

    async def project(self, *, lock=False):
        """Resolve the existing studio project before accessing any story data."""
        query = select(Project.id).where(Project.id == self.project_id)
        if await self.db.scalar(query.with_for_update() if lock else query) != self.project_id:
            raise HTTPException(404, "项目不存在")

    async def identities(self, request: StoryQuery) -> StoryList:
        """Only explicit project settings may appear in this list."""
        await self.project()
        identity_id = str(request.identity_id) if request.identity_id else None
        query = self.current_receipts()
        if identity_id:
            query = query.where(StoryDecision.identity_id == identity_id)
        items = (await self.db.scalars(query)).all()
        if identity_id and not items:
            raise HTTPException(404, "故事身份不存在")
        return StoryList(project_id=self.project_id, items=items)

    async def search(self, batch: StorySearchBatch) -> CandidateResults:
        """Resolve project access again before interpreting a continuation."""
        await self.project()
        query = self.current_receipts().limit(batch.scan_limit + 1).execution_options(yield_per=32)
        rows = await self.db.stream_scalars(query)
        try:
            return await candidates(self.project_id, batch, rows)
        finally:
            await rows.close()

    def current_receipts(self):
        latest = select(StoryDecision.identity_id, func.max(StoryDecision.revision).label("revision")).where(
            StoryDecision.project_id == self.project_id
        ).group_by(StoryDecision.identity_id).subquery()
        return select(StoryDecision.receipt).where(
            StoryDecision.project_id == self.project_id,
            StoryDecision.identity_id == latest.c.identity_id,
            StoryDecision.revision == latest.c.revision,
        ).order_by(StoryDecision.identity_id)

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
            if (alias_conditions(original) != (change.alias_conditions or [AliasCondition()] * len(change.attributes.get("aliases", [])))
                    or original.attributes != change.attributes or original.revision != change.expected_revision + 1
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


def alias_conditions(item: StoryIdentity):
    """Older receipts have no conditions."""
    return [f.condition or AliasCondition() for f in item.facts if f.field == "aliases"]


def build_receipt(project_id: str, identity_id: str, change: StoryWrite, previous: StoryIdentity | None):
    """Keep evidence for unchanged values, even if multi-valued fields were reordered."""
    if previous and change.alias_conditions is None and any(c != AliasCondition() for c in alias_conditions(previous)):
        raise HTTPException(409, "请核对并提交称谓条件")
    existing = defaultdict(deque)
    for fact in previous.facts if previous else []:
        existing[fact.field, fact.value, fact.condition].append(fact)
    facts = []
    decision_id = str(change.request_id)
    for field, values in {"identity": identity_id, **change.attributes}.items():
        for index, value in enumerate(values if isinstance(values, list) else [values]):
            condition = change.alias_conditions[index] if field == "aliases" and change.alias_conditions else None
            if condition == AliasCondition():
                condition = None
            matches = existing[field, value, condition]
            facts.append(matches.popleft() if matches else StoryFact(
                id=str(uuid4()), field=field, value=value, condition=condition, decision_id=decision_id,
            ))
    return StoryIdentity(project_id=project_id, id=identity_id, revision=change.expected_revision + 1,
                         request_id=decision_id, attributes=change.attributes, facts=facts)

"""Read and write explicit creator decisions within one project transaction."""
from collections import defaultdict, deque
from contextlib import contextmanager
from typing import Iterator, Protocol
from uuid import UUID, uuid4

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.schemas.studio.story_search import StorySearchBatch, CandidateResults
from app.services.studio.story_search import candidates
from app.schemas.studio.story_evidence import EvidenceQuery, EvidenceReport
from app.services.studio.story_evidence import read_evidence
from app.core.story_attributes import attributes
from app.models import Project, StoryDecision
from app.schemas.studio.story_identities import (
    AliasCondition, RoleWrite, StoryDetails, StoryFact, StoryIdentity, StoryList, StoryQuery, StoryRole, StoryWrite,
)
from app.schemas.studio.common_neighbors import CommonNeighbors, NeighborQuery
from app.schemas.studio.relation_paths import PathQuery, StoryPaths
from app.schemas.studio.story_relations import DirectQuery, DirectRelations, RelationWrite, StoryRelation
from app.services.studio.story_relations import write_relation
from app.services.studio.story_reviews import protect_identity
from app.services.studio.common_neighbors import common_neighbors
from app.services.studio.relation_paths import shortest_paths
from app.services.studio.relation_query import LocalAdjacency, RelationAccess, direct


class ProjectStoryGraphReader(Protocol):
    """A reader bound to a single project."""

    async def identities(self, request: StoryQuery) -> StoryList: ...

    async def details(self, request: StoryDetails) -> StoryList: ...

    async def search(self, batch: StorySearchBatch) -> CandidateResults: ...
    async def relations(self, identity: UUID) -> DirectRelations: ...

    async def query_relations(self, query: DirectQuery, *, access: RelationAccess = RelationAccess()) -> DirectRelations: ...

    async def common_neighbors(self, query: NeighborQuery, *, access: RelationAccess = RelationAccess()) -> CommonNeighbors: ...

    async def paths(self, query: PathQuery, *, access: RelationAccess = RelationAccess()) -> StoryPaths: ...

    async def decision(self, request_id: UUID) -> StoryIdentity: ...

    async def evidence(self, query: EvidenceQuery) -> EvidenceReport: ...


class ProjectStoryGraphWriter(Protocol):
    """Writes participate in the caller's MySQL transaction."""

    async def submit(self, change: StoryWrite) -> StoryIdentity: ...

    async def save_relation(self, change: RelationWrite) -> StoryRelation: ...


class _ProjectReader:
    """Use the caller's session and never commit independently."""

    def __init__(self, db: AsyncSession, project_id: str):
        self.db = db
        self.project_id = project_id

    async def relations(self, identity: UUID) -> DirectRelations:
        return await self.query_relations(DirectQuery(identity=identity))

    async def query_relations(self, query: DirectQuery, *, access: RelationAccess = RelationAccess()) -> DirectRelations:
        return await direct(self.db, self.project_id, query, self.current_receipts(), access)

    async def common_neighbors(self, query: NeighborQuery, *, access: RelationAccess = RelationAccess()) -> CommonNeighbors:
        return await common_neighbors(self, query, access)

    async def paths(self, query: PathQuery, *, access: RelationAccess = RelationAccess()) -> StoryPaths:
        return await shortest_paths(self, query, access)

    async def evidence(self, query: EvidenceQuery) -> EvidenceReport:
        """Both readers resolve full sources on demand, outside adjacency storage."""
        return await read_evidence(self, query.kind, query.subject_id)

    async def project(self, *, lock=False):
        """Resolve the existing studio project before accessing any story data."""
        query = select(Project.id).where(Project.id == self.project_id)
        if await self.db.scalar(query.with_for_update() if lock else query) != self.project_id:
            raise HTTPException(404, "项目不存在")

    async def identities(self, request: StoryQuery) -> StoryList:
        """Only explicit project settings may appear in this list."""
        await self.project()
        identity_id = str(request.identity_id) if request.identity_id else None
        query = self.current_receipts(include_merged=bool(identity_id))
        if identity_id:
            query = query.where(StoryDecision.identity_id == identity_id)
        items = list(await self.db.scalars(query.limit(21)))
        if len(items) > 20:
            raise HTTPException(409, "身份超过 20 项，请使用分页检索")
        if identity_id and not items:
            raise HTTPException(404, "故事身份不存在")
        return StoryList(project_id=self.project_id, items=items)

    async def details(self, request: StoryDetails) -> StoryList:
        """Resolve the whole batch or fail without returning a partial set."""
        await self.project()
        keys = [str(identity) for identity in request.ids]
        query = self.current_receipts().where(StoryDecision.identity_id.in_(keys))
        rows = {row["id"]: row for row in await self.db.scalars(query)}
        if not rows.keys() >= set(keys):
            raise HTTPException(404, "故事身份不存在")
        return StoryList(project_id=self.project_id, items=[rows[key] for key in keys])

    async def search(self, batch: StorySearchBatch) -> CandidateResults:
        """Resolve project access again before interpreting a continuation."""
        await self.project()
        query = self.current_receipts().limit(batch.scan_limit + 1).execution_options(yield_per=32)
        rows = await self.db.stream_scalars(query)
        try:
            return await candidates(self.project_id, batch, rows)
        finally:
            await rows.close()

    def current_receipts(self, *, include_merged=False):
        latest = select(StoryDecision.identity_id, func.max(StoryDecision.revision).label("revision")).where(
            StoryDecision.project_id == self.project_id
        ).group_by(StoryDecision.identity_id).subquery()
        query = select(StoryDecision.receipt).where(
            StoryDecision.project_id == self.project_id,
            StoryDecision.identity_id == latest.c.identity_id,
            StoryDecision.revision == latest.c.revision,
        ).order_by(StoryDecision.identity_id)
        return query if include_merged else query.where(
            StoryDecision.receipt["merged_into"].as_string().is_(None),
            StoryDecision.receipt["removed"].as_boolean().is_not(True),
        )

    async def decision(self, request_id: UUID) -> StoryIdentity:
        """Return the original setting even after a later edit."""
        await self.project()
        row = await self.db.get(StoryDecision, (self.project_id, str(request_id)))
        if not row:
            raise HTTPException(404, "创作者决定不存在")
        return StoryIdentity.model_validate(row.receipt)


class _LocalReader(_ProjectReader):
    """Task-local adjacency, with no write interface."""

    def __init__(self, db, project_id):
        super().__init__(db, project_id)
        self.adjacency = LocalAdjacency()

    async def query_relations(self, query: DirectQuery, *, access: RelationAccess = RelationAccess()) -> DirectRelations:
        return await direct(self.db, self.project_id, query, self.current_receipts(), access,
                            adjacency=self.adjacency)


class ProjectStoryGraph(_ProjectReader):
    """Keep writes in the caller's transaction and direct reads uncached by default."""

    @contextmanager
    def local_reader(self) -> Iterator[ProjectStoryGraphReader]:
        """Share only authorized adjacency across a batch of related reads."""
        reader = _LocalReader(self.db, self.project_id)
        try:
            yield reader
        finally:
            reader.adjacency.pages.clear()
            reader.adjacency = None

    async def save_relation(self, change: RelationWrite) -> StoryRelation:
        await self.project(lock=True)
        return await write_relation(self.db, self.project_id, change)

    async def submit(self, change: StoryWrite, *, chapter_source=None, chapter_creation=False) -> StoryIdentity:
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
            conditions = change.alias_conditions or [AliasCondition()] * len(change.attributes.get("aliases", []))
            same_values = not original.removed and original.attributes == change.attributes and original.statements == change.statements
            same_edits = original_role_change(original) == change.role and original.dispositions == change.dispositions
            if (alias_conditions(original) != conditions or not same_values or not same_edits
                    or original.revision != change.expected_revision + 1
                    or target != (str(change.identity_id) if change.identity_id else None)):
                raise HTTPException(409, "请求标识已用于其他设定")
            return original
        previous = None
        identity_id = str(change.identity_id or uuid4())
        if change.identity_id:
            data = await self.db.scalar(select(StoryDecision.receipt).where(
                StoryDecision.project_id == self.project_id, StoryDecision.identity_id == identity_id,
            ).order_by(StoryDecision.revision.desc()).limit(1).with_for_update())
            if not data or data.get("merged_into") or data.get("removed"):
                raise HTTPException(404, "故事身份不存在")
            previous = StoryIdentity.model_validate(data)
        if change.expected_revision != (previous.revision if previous else 0):
            raise HTTPException(409, "设定已变化，请重新核对")
        receipt = build_receipt(self.project_id, identity_id, change, previous)
        if chapter_creation:
            if previous:
                raise HTTPException(409, "新身份不能覆盖已有设定")
            for fact in receipt.facts:
                fact.origin = "chapter"
        if chapter_source is not None:
            # 每条章源只对应本次新增的一个原子事实，原确认不提供额外独立支持。
            new = [fact for fact in receipt.facts if fact.decision_id == decision_id]
            if len(new) != 1 or new[0].field == "identity" or attributes(change.attributes["kind"])[new[0].field].required:
                raise HTTPException(409, "称谓或原有设定已变化，请重新核对")
            new[0].origin = "chapter"
            chapter_source.fact_id = new[0].id
            self.db.add(chapter_source)
        await protect_identity(self.db, receipt)
        self.db.add(StoryDecision(project_id=self.project_id, request_id=decision_id,
                                  identity_id=identity_id, revision=receipt.revision, receipt=receipt.model_dump()))
        await self.db.flush()
        return receipt


def original_role_change(receipt: StoryIdentity) -> RoleWrite | None:
    """Recover the submitted edit for replay, excluding the generated id on creation."""
    for role in receipt.roles:
        if role.decision_id == receipt.request_id:
            fields = role.model_dump(include=set(RoleWrite.model_fields))
            if role.created_by_decision == receipt.request_id:
                fields.pop("id")
            return RoleWrite(**fields)
    return None


def alias_conditions(item: StoryIdentity):
    """Older receipts have no conditions."""
    return [f.condition or AliasCondition() for f in item.facts if f.field == "aliases"]


def transfer_sources(previous: StoryIdentity | None, change: StoryWrite):
    """Account for every retired value exactly once against the locked revision."""
    fields = attributes(change.attributes["kind"])
    facts = previous.facts if previous else []
    retired = {fact.id: fact for fact in facts if fact.field != "identity" and fact.field not in fields}
    if retired.keys() != change.dispositions.keys():
        raise HTTPException(422, "请逐项处理不再适用的属性")
    sources = defaultdict(list)
    for key, fact in retired.items():
        target = change.dispositions[key]
        if target == "remove":
            continue
        values = change.attributes.get(target)
        if target == "identification" and values and fact.value in values:
            index = 0
        elif target in fields and fields[target].kinds and values:
            entries = values if isinstance(values, list) else [values]
            states = change.statements.get(target, ["affirmed"] * len(entries))
            index = next((i for i, value in enumerate(entries) if value == fact.value and states[i] == fact.statement
                          and (target, i) not in sources), None)
        else:
            index = None
        if index is None:
            raise HTTPException(422, f"{fact.field} → {target}：请核对归类后的值与状态")
        sources[target, index].extend([fact.decision_id, *fact.sources])
    note = change.attributes.get("identification")
    if ("identification", 0) in sources:
        for fact in facts:
            if fact.field == "identification" and fact.value in note:
                sources["identification", 0].extend([fact.decision_id, *fact.sources])
    return sources


def build_receipt(project_id: str, identity_id: str, change: StoryWrite, previous: StoryIdentity | None):
    """Keep evidence for unchanged values, even if multi-valued fields were reordered."""
    if previous and change.alias_conditions is None and any(c != AliasCondition() for c in alias_conditions(previous)):
        raise HTTPException(409, "请核对并提交称谓条件")
    sources = transfer_sources(previous, change)
    existing = defaultdict(deque)
    for fact in previous.facts if previous else []:
        existing[fact.field, fact.value, fact.condition, fact.statement].append(fact)
    facts = []
    decision_id = str(change.request_id)
    for field, values in {"identity": identity_id, **change.attributes}.items():
        for index, value in enumerate(values if isinstance(values, list) else [values]):
            condition = change.alias_conditions[index] if field == "aliases" and change.alias_conditions else None
            if condition == AliasCondition():
                condition = None
            statement = change.statements[field][index] if field in change.statements else "affirmed"
            matches = existing[field, value, condition, statement]
            transferred = sources[field, index]
            if matches and not transferred:
                facts.append(matches.popleft())
                continue
            facts.append(StoryFact(
                sources=list(dict.fromkeys(transferred)),
                id=str(uuid4()), field=field, value=value, condition=condition, statement=statement, decision_id=decision_id,
            ))
    return StoryIdentity(project_id=project_id, id=identity_id, revision=change.expected_revision + 1,
                         request_id=decision_id, attributes=change.attributes, facts=facts,
                         statements=change.statements, dispositions=change.dispositions,
                         roles=updated_roles(identity_id, change, previous))


def updated_roles(identity_id: str, change: StoryWrite, previous: StoryIdentity | None):
    """An identity edit never infers a stage or changes an existing stage decision."""
    roles = list(previous.roles) if previous else []
    if change.role:
        decision = str(change.request_id)
        if change.role.id:
            for index, existing in enumerate(roles):
                if existing.id == change.role.id:
                    roles[index] = existing.model_copy(update={**change.role.model_dump(), "decision_id": decision})
                    return roles
            raise HTTPException(404, "该身份下不存在此故事角色")
        roles.append(StoryRole(**change.role.model_dump(exclude={"id"}), id=str(uuid4()),
                               identity_id=identity_id, decision_id=decision, created_by_decision=decision))
    return roles

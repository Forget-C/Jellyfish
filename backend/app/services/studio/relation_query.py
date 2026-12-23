"""Bounded project graph reads. Apply eligibility before filtering and paging."""
from dataclasses import dataclass
from hashlib import sha256
import json

from fastapi import HTTPException
from sqlalchemy import func, or_, select
from sqlalchemy.orm import aliased

from app.core.story_relations import relations
from app.models.story_evidence import StorySourceChange, StoryEvidence, StoryPending
from app.models import Project, StoryDecision, StoryReview
from app.models import StoryRelationDecision as Decision
from app.schemas.studio.story_relations import DirectRelations, DirectQuery, StoryRelation
from app.services.studio.story_search import cursor
from app.services.studio.story_periods import common_period
from app.services.studio.story_reviews import blocked_relation, unsupported_relation


@dataclass(frozen=True)
class RelationAccess:
    """Trusted caller scope, never accepted from a request body."""

    identities: frozenset[str] | None = None
    grant: str = "studio"


async def read_basis(db, project, access):
    """The decision logs are append-only. Hold a shared project lock across
    reads under READ COMMITTED, paired with the writers' exclusive lock.
    """
    if await db.scalar(select(Project.id).where(Project.id == project).with_for_update(read=True)) != project:
        raise HTTPException(404, "项目不存在")
    counts = [await db.scalar(select(func.count()).select_from(model).where(model.project_id == project))
              for model in (StoryDecision, Decision, StoryReview, StorySourceChange, StoryEvidence)]
    allowed = sorted(access.identities) if access.identities is not None else None
    return sha256(json.dumps([project, access.grant, allowed, counts]).encode()).hexdigest()


def matching(project: str, request: DirectQuery, *, paused=False):
    """A newer revision supersedes the old one even if its endpoints changed."""
    newer = aliased(Decision)
    identity = str(request.identity)
    source, target = Decision.source_id, Decision.target_id
    suspended = or_(blocked_relation(project), unsupported_relation(project))
    query = select(Decision.receipt).where(
        Decision.project_id == project,
        suspended if paused else ~suspended,
        or_(source == identity, target == identity),
        Decision.receipt["confirmed_setting"].as_boolean().is_(True),
        ~select(newer.revision).where(newer.project_id == project, newer.relation_id == Decision.relation_id,
                                     newer.revision > Decision.revision).exists(),
    ).order_by(Decision.relation_id)
    for endpoint in (source, target):
        query = query.where(select(StoryDecision.identity_id).where(
            StoryDecision.project_id == project, StoryDecision.identity_id == endpoint,
        ).exists())
    if request.peer:
        peer = str(request.peer)
        query = query.where(or_(source == peer, target == peer), peer != identity)
    if request.direction != "both":
        end = source if request.direction == "forward" else target
        query = query.where(or_(end == identity, Decision.receipt["symmetric"].as_boolean().is_(True)))
    if request.category:
        query = query.where(Decision.receipt["category"].as_string() == request.category)
    if request.semantic:
        query = query.where(Decision.receipt["semantic"].as_string() == request.semantic)
    return query


class LocalAdjacency:
    """A single task and grant can retain up to 50 slices of at most 20 edges."""

    def __init__(self):
        self.basis = None
        self.pages = {}

    def bind(self, basis):
        if basis != self.basis:
            self.pages.clear()
            self.basis = basis

    def remember(self, key, items, names, more):
        if len(self.pages) >= 50:
            self.pages.pop(next(iter(self.pages)))
        self.pages[key] = ([edge.model_copy() for edge in items], names, more)


async def direct(db, project, request, identities, access, *, paused=False, adjacency=None):
    """Limit matching edges over the whole traversal, with one lookahead."""
    keys = {str(request.identity)}
    if request.peer:
        keys.add(str(request.peer))
    if access.identities is not None and not keys.issubset(access.identities):
        raise HTTPException(403, "无权查阅此关系")
    basis = await read_basis(db, project, access)
    if adjacency is not None:
        adjacency.bind(basis)
    scope = [basis, paused, request.model_dump(mode="json", exclude={"cursor"})]
    offset = int(request.cursor.split("-")[0]) if request.cursor else 0
    if request.cursor and (offset >= request.scan_limit or request.cursor != cursor(scope, offset)):
        raise HTTPException(409, "授权、条件或读取依据已变化，请重新查阅")
    size = min(request.limit, request.scan_limit - offset)
    # Period and result limits apply after loading this ordered slice of neighbors.
    key = (request.identity, request.peer, request.category, request.semantic, request.direction, paused, offset, size)
    if adjacency is not None and key in adjacency.pages:
        edges, names, more = adjacency.pages[key]
        items = [edge.model_copy() for edge in edges]
    else:
        query = matching(project, request, paused=paused)
        if access.identities is not None:
            query = query.where(Decision.source_id.in_(access.identities), Decision.target_id.in_(access.identities))
        items, names, more = await _neighbors(db, project, query, identities, keys, offset, size)
        if adjacency is not None:
            adjacency.remember(key, items, names, more)
    status = "complete" if items else "no_match"
    continuation = None
    if more:
        status = "limited" if offset + size == request.scan_limit else "more"
        if status == "more":
            continuation = cursor(scope, offset + size)
    roles = {key: [item.source, item.target] for key, item in relations().items() if item.category in ("kinship", "social", "organization")}
    times = {}
    if request.year_from is not None:
        times = {str(item.id): common_period([item], request.year_from, request.year_to)[0] for item in items}
    return DirectRelations(items=items, names=names, roles=roles, status=status, time_status=times,
                           basis=basis, next_cursor=continuation)


async def _neighbors(db, project, query, identities, keys, offset, size):
    """Only load endpoint labels and bounded relation settings, never source documents."""
    rows = (await db.scalars(query.offset(offset).limit(size + 1))).all()
    more = len(rows) > size
    if more:
        rows.pop()
    for row in rows:
        keys.update((row["source_id"], row["target_id"]))
    names = await endpoint_names(db, identities, keys)
    items = [StoryRelation.model_validate(row) for row in rows]
    # Keep historical decisions intact. Only established boundaries may prove overlap.
    by_id = {str(item.id): item for item in items}
    if by_id:
        missing = await db.execute(select(StoryPending.subject_id, StoryPending.field).where(
            StoryPending.project_id == project, StoryPending.kind == "relation",
            StoryPending.subject_id.in_(by_id), StoryPending.field.in_(("start_year", "end_year")),
        ))
        for key, field in missing:
            setattr(by_id[key], field, None)
    return items, names, more


async def endpoint_names(db, identities, keys):
    """Project only labels for the requested identities."""
    people = await db.execute(identities.where(StoryDecision.identity_id.in_(keys)).with_only_columns(
        StoryDecision.identity_id, StoryDecision.receipt["attributes"]["display_name"].as_string()))
    names = dict(people.all())
    if names.keys() != keys:
        raise HTTPException(404, "找不到本项目的关系端点")
    return names

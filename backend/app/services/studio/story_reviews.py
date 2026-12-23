"""Formal traversal and edits share the current per-fact guard."""
from fastapi import HTTPException
from sqlalchemy import or_, select
from sqlalchemy.orm import aliased

from app.models.story_evidence import StoryPending
from app.models import StoryRelationDecision, StoryReview as Review


def guards(project):
    """A later explicit resolution supersedes the guard, without deleting history."""
    newer = aliased(Review)
    return select(Review).where(
        Review.project_id == project, Review.blocked.is_(True),
        ~select(newer.sequence).where(newer.project_id == project, newer.fact_id == Review.fact_id,
                                      newer.sequence > Review.sequence).exists(),
    )


def unsupported_relation(project):
    """Only an unsupported identity itself suspends incident edges."""
    edge = StoryRelationDecision
    return select(StoryPending).where(StoryPending.project_id == project, or_(
        (StoryPending.kind == "relation") & (StoryPending.subject_id == edge.relation_id)
        & StoryPending.field.not_in(("start_year", "end_year")),
        (StoryPending.kind == "identity") & (StoryPending.field == "identity")
        & or_(StoryPending.subject_id == edge.source_id, StoryPending.subject_id == edge.target_id),
    )).exists()


def blocked_relation(project):
    """Apply before limiting eligible edges. Only identity existence affects all incident edges."""
    edge = StoryRelationDecision
    return guards(project).where(or_(
        (Review.kind == "relation") & (Review.subject_id == edge.relation_id),
        (Review.kind == "identity") & (Review.field == "identity")
        & or_(Review.subject_id == edge.source_id, Review.subject_id == edge.target_id),
    )).exists()


async def protect_identity(db, receipt):
    """Keep a disputed value intact while allowing unrelated edits."""
    query = guards(receipt.project_id).where(Review.kind == "identity", Review.subject_id == receipt.id,
                                             Review.fact_id.not_in([item.id for item in receipt.facts]))
    if await db.scalar(query):
        raise HTTPException(409, "请先在身份事实依据中明确修订或撤销原决定")


async def protect_relation(db, project, change):
    """Prevent duplicate writes from either end of a guarded relation."""
    edge = StoryRelationDecision
    a, b = str(change.source_id), str(change.target_id)
    same_pair = or_((edge.source_id == a) & (edge.target_id == b),
                    (edge.source_id == b) & (edge.target_id == a))
    newer = aliased(edge)
    query = select(edge).where(
        edge.project_id == project,
        or_(blocked_relation(project), (edge.relation_id != str(change.relation_id)) & unsupported_relation(project)),
        ~select(newer.revision).where(newer.project_id == project, newer.relation_id == edge.relation_id,
                                      newer.revision > edge.revision).exists(),
        or_(edge.relation_id == str(change.relation_id),
            same_pair & (edge.receipt["scope"].as_string() == change.scope)
            & (edge.receipt["semantic"].as_string() == change.semantic)),
    )
    for prior in await db.scalars(query):
        if prior.relation_id != str(change.relation_id):
            start, end = prior.receipt.get("start_year"), prior.receipt.get("end_year")
            earlier = start is not None and change.end_year is not None and change.end_year < start
            if earlier or (end is not None and change.start_year is not None and change.start_year > end):
                continue
            if change.condition and prior.receipt.get("condition") and change.condition != prior.receipt["condition"]:
                continue
        raise HTTPException(409, "存在待复核的依据、反证或排除，请先核对原决定")

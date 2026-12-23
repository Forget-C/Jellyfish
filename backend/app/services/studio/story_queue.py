"""Project-local review list derived from current facts and unconsumed split decisions."""
from collections import defaultdict
from itertools import combinations

from sqlalchemy import select
from sqlalchemy.orm import aliased

from app.models import StoryChange, StoryReview, StoryRelationDecision as Edge
from app.models.story_evidence import StoryPending
from app.schemas.studio.story_identities import StoryIdentity
from app.schemas.studio.story_queue import StoryConcern
from app.services.studio.story_evidence import _facts


def _reasons(fact, pending, reviews):
    """Keep and defer cannot clear a conflict. Exclusion is an explicit decision."""
    disputed = fact.statement == "disputed"
    deferred = excluded = False
    for review in reviews:
        if review.get("peer_id"):
            continue
        action = review["action"]
        if action in ("revise", "revoke", "phase", "independent"):
            deferred = disputed = excluded = False
        elif action == "exclude":
            excluded = True
        elif action == "defer":
            deferred = True
        elif action in ("conflict", "doubt", "dialogue", "retelling"):
            disputed = True
    if excluded:
        return []
    reasons = []
    if disputed:
        reasons.append("identity" if fact.field == "identity" else "dispute")
    if fact.id in pending:
        reasons.append("unsupported")
    if deferred:
        reasons.append("defer")
    return reasons


def _roles(person):
    for role in person.roles:
        if role.confirmation == "pending":
            yield StoryConcern(id=role.id, reasons=["stage"], identity=person, role_id=role.id)
        for index, note in enumerate(role.notes):
            if note.pending:
                yield StoryConcern(id=f"{role.id}:{note.decision}:{note.key}:{index}", reasons=["ownership"],
                                   identity=person, role_id=role.id, note_index=index)


async def queue(graph):
    """Index manual assessments once, visiting only relations with recorded concerns."""
    # Duplicate detection needs all active names, including identities beyond page one.
    await graph.project()
    people = {row["id"]: StoryIdentity.model_validate(row)
              for row in await graph.db.scalars(graph.current_receipts())}
    reviews = defaultdict(list)
    distinct = set()
    edges = set()
    for row in await graph.db.scalars(select(StoryReview).where(
            StoryReview.project_id == graph.project_id).order_by(StoryReview.sequence)):
        reviews[row.fact_id].append(row.receipt)
        if row.kind == "relation":
            edges.add(row.subject_id)
        peer = row.receipt.get("peer_id")
        if peer:
            pair = tuple(sorted((row.subject_id, peer)))
            if row.receipt["action"] == "distinct":
                distinct.add(pair)
            else:
                distinct.discard(pair)
    pending = set()
    for row in await graph.db.scalars(select(StoryPending).where(StoryPending.project_id == graph.project_id)):
        pending.add(row.fact_id)
        if row.kind == "relation":
            edges.add(row.subject_id)
    items = []
    names = defaultdict(list)
    for person in people.values():
        names[person.attributes["display_name"].strip().casefold()].append(person)
        items.extend(_roles(person))
        for fact in person.facts:
            if reasons := _reasons(fact, pending, reviews[fact.id]):
                items.append(StoryConcern(id=fact.id, reasons=reasons, identity=person, fact_id=fact.id))
    for group in names.values():
        for first, second in combinations(group, 2):
            if (first.id, second.id) not in distinct:
                key = next(f.id for f in first.facts if f.field == "identity")
                items.append(StoryConcern(id=f"{first.id}:{second.id}", reasons=["duplicate"],
                                          identity=first, peer=second, fact_id=key))
    newer = aliased(Edge)
    current = select(Edge.receipt).where(
        Edge.project_id == graph.project_id, Edge.relation_id.in_(edges),
        Edge.receipt["confirmed_setting"].as_boolean().is_(True),
        ~select(newer.revision).where(newer.project_id == graph.project_id, newer.relation_id == Edge.relation_id,
                                      newer.revision > Edge.revision).exists(),
    ).order_by(Edge.relation_id)
    for edge in await graph.db.scalars(current):
        for fact in await _facts(graph, "relation", edge["id"]):
            if reasons := _reasons(fact, pending, reviews[fact.id]):
                items.append(StoryConcern(id=fact.id, reasons=reasons, identity=people[edge["source_id"]],
                                          peer=people[edge["target_id"]], relation=edge, fact_id=fact.id))
    # Expiry only removes the snapshot. Only a committed undo resolves the split.
    undo = aliased(StoryChange)
    reversed_split = select(undo.sequence).where(
        undo.project_id == graph.project_id, undo.operation == "undo",
        undo.receipt["change_id"].as_string() == StoryChange.request_id,
    ).exists()
    for split in await graph.db.scalars(select(StoryChange.receipt).where(
            StoryChange.project_id == graph.project_id, StoryChange.operation == "split",
            ~reversed_split).order_by(StoryChange.sequence)):
        missing = [key for key, owner in split["assignments"].items() if owner is None]
        if missing:
            original = split["plan"]["original"]
            items.append(StoryConcern(id=split["request_id"], reasons=["split"], identity=original,
                                      split=split["plan"], unassigned=missing))
    return items

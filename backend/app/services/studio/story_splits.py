"""Assign original facts without duplicating their evidence or inferring a new owner."""
from uuid import UUID, uuid4

from fastapi import HTTPException
from sqlalchemy import select

from app.core.story_attributes import attributes
from app.core.story_relations import relations
from app.models import StoryChange, StoryDecision
from app.schemas.studio.story_identities import StoryIdentity, StoryWrite
from app.schemas.studio.story_relations import DirectQuery, StoryRelation
from app.schemas.studio.story_splits import SplitLink, SplitPreview, SplitReceipt, SplitTarget
from app.services.studio.relation_query import matching
from app.services.studio import story_chapter_links
from app.services.studio.story_change_log import fingerprint, record, replay
from app.services.studio.story_evidence import report
from app.services.studio.story_identities import build_receipt
from app.services.studio.story_relations import migrate_relation

_FIXED = {"identity", "display_name", "kind", "category"}


async def preview(graph, change):
    """Read both formal and suspended references under the same lock as ordinary writes."""
    await graph.project(lock=True)
    row = await graph.db.scalar(graph.current_receipts().where(StoryDecision.identity_id == str(change.identity_id)))
    if not row:
        raise HTTPException(404, "故事身份不存在")
    original = StoryIdentity.model_validate(row)
    evidence = await report(graph, "identity", change.identity_id)
    redirects = await graph.db.scalars(graph.current_receipts(include_merged=True).where(
        StoryDecision.receipt["merged_into"].as_string() == original.id))
    redirect_ids = [entry["id"] for entry in redirects]
    catalog = relations()
    links = []
    query = DirectQuery(identity=change.identity_id)
    for paused in (False, True):
        for data in await graph.db.scalars(matching(graph.project_id, query, paused=paused)):
            edge = StoryRelation.model_validate(data)
            peer = edge.target_id if edge.source_id == change.identity_id else edge.source_id
            other = await graph.db.scalar(graph.current_receipts().where(StoryDecision.identity_id == str(peer)))
            if not other:
                raise HTTPException(409, "请核对关系另一端")
            facts = (await report(graph, "relation", edge.id)).items
            links.append(SplitLink(before=edge, facts=facts, reading=catalog[edge.semantic].forward,
                                   peer=other["attributes"]["display_name"], paused=paused))
    plan = SplitPreview(original=original, facts=evidence.items, links=links, redirects=redirect_ids, basis="")
    plan.chapters = await story_chapter_links.links(graph, {original.id})
    plan.basis = fingerprint([plan.model_dump(mode="json"), evidence.model_dump(mode="json")])
    return plan


async def ownership_state(graph, people):
    """Include references, source groups, redirects and exclusions for each resulting owner."""
    await graph.db.flush()
    return [(await preview(graph, SplitTarget(identity_id=item.id))).basis for item in people]


def _identity(original, command, index):
    """Only required fields are newly asserted. Preserve per-occurrence conditions and IDs."""
    kept = index == command.retain
    key = original.id if kept else str(uuid4())
    values = {field: value for field, value in original.attributes.items() if field in _FIXED}
    values["display_name"] = command.names[index]
    write = StoryWrite(request_id=uuid4(), expected_revision=original.revision if kept else 0, attributes=values,
                       alias_conditions=[])
    result = build_receipt(original.project_id, key, write, original if kept else None)
    fields = attributes(values["kind"])
    statements = {}
    for fact in original.facts:
        if fact.field in _FIXED or command.assignments[fact.id] != index:
            continue
        result.facts.append(fact)
        if fields[fact.field].multiple:
            result.attributes.setdefault(fact.field, []).append(fact.value)
        else:
            result.attributes[fact.field] = fact.value
        if fact.field in original.statements:
            statements.setdefault(fact.field, []).append(fact.statement)
    result.statements = statements
    result.roles = [role.model_copy(update={"identity_id": key}) for role in original.roles
                    if command.assignments[role.id] == index]
    return result


def _validate(plan, command):
    movable = {fact.id for fact in plan.facts if fact.field not in _FIXED}
    movable.update(row.id for row in plan.chapters)
    movable.update(role.id for role in plan.original.roles)
    movable.update(str(link.before.id) for link in plan.links)
    if movable != command.assignments.keys():
        raise HTTPException(422, "请逐项指定归属或留待核对")
    for fact in plan.facts:
        if (fact.blocked or fact.pending) and (
                fact.field in _FIXED or command.assignments[fact.id] != command.retain):
            raise HTTPException(409, "请先核对身份事实的依据或排除决定")
    for link in plan.links:
        if command.assignments[str(link.before.id)] != command.retain and (
                link.paused or any(item.pending or item.blocked for item in link.facts)):
            raise HTTPException(409, "请先核对关系的依据或排除决定")


def _move(graph, link, original, owner):
    """Changing to a freshly allocated ID cannot collide with another pair."""
    edge = link.before
    if owner == original:
        return edge
    field = "source_id" if str(edge.source_id) == original else "target_id"
    update = {field: UUID(owner)} if owner else {"confirmed_setting": False}
    return migrate_relation(graph, edge, edge.model_copy(update=update))


async def commit(graph, command):
    """Recompute dependencies before any write and commit all results with one receipt."""
    prior = await replay(graph, "split", command)
    if prior:
        return SplitReceipt.model_validate(prior)
    plan = await preview(graph, command)
    if plan.basis != command.basis:
        raise HTTPException(409, "身份、关系或依据已变化，请重新核对")
    _validate(plan, command)
    await story_chapter_links.validate_split(graph, plan, command)
    results = [_identity(plan.original, command, i) for i in range(len(command.names))]
    for item in results:
        graph.db.add(StoryDecision(project_id=graph.project_id, request_id=item.request_id, identity_id=item.id,
                                   revision=item.revision, receipt=item.model_dump(mode="json")))
    owners = {key: results[i].id if i is not None else None for key, i in command.assignments.items()}
    edges = [_move(graph, link, plan.original.id, owners[str(link.before.id)]) for link in plan.links]
    receipt = SplitReceipt(project_id=graph.project_id, request_id=command.request_id, plan=plan,
                           results=results, relations=edges, assignments=owners)
    moved = await story_chapter_links.migrate(graph, plan.chapters, owners, {p.id: p for p in results})
    await record(graph, "split", command, receipt, {
        "moved": moved, "ownership": await ownership_state(graph, results),
        "original": plan.original.request_id, "results": [item.request_id for item in results],
        "relations": [{"before": str(link.before.request_id), "after": str(edge.request_id)}
                      for link, edge in zip(plan.links, edges) if edge != link.before],
    })
    return receipt


async def history(graph, identity_id):
    """Find the original receipt from any resulting identity, even after ordinary edits."""
    await graph.project()
    rows = await graph.db.scalars(select(StoryChange.receipt).where(
        StoryChange.project_id == graph.project_id, StoryChange.operation == "split",
        StoryChange.receipt["results"].as_string().contains(str(identity_id)),
    ).order_by(StoryChange.sequence.desc()))
    return [SplitReceipt.model_validate(row) for row in rows
            if any(item["id"] == str(identity_id) for item in row["results"])]

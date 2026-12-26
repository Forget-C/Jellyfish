"""Project-scoped inverse decisions. Never replace an entire story graph."""
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import select

from app.models import StoryChange, StoryRelationDecision as Edge
from app.schemas.studio.story_relations import StoryRelation
from app.schemas.studio.story_undo import UndoEntry, UndoItem, UndoPreview, UndoReceipt
from app.services.studio.story_change_log import UNDO_LIMIT, expire_undo, fingerprint, record, replay, undo_candidates
from app.services.studio import story_link_undo
from app.services.studio.story_evidence import report
from app.services.studio.story_relations import check_restoration
from app.services.studio.story_undo_ownership import ownership_item, restore_owners


def _entry(row):
    if row.operation == "links":
        return UndoEntry.model_validate(row.receipt)
    if row.operation == "relations":
        edits = sum(item["confirmed_setting"] for item in row.receipt["results"])
        title = f"批量修订 {edits} 条 · 解除关联 {len(row.receipt['results']) - edits} 条"
    elif row.operation == "roles":
        title = "改派角色 · " + row.receipt["owner"]["attributes"]["display_name"] + " → " + (
            row.receipt["destination"]["attributes"]["display_name"])
    elif row.operation == "merge":
        title = "合并身份 · " + row.receipt["result"]["attributes"]["display_name"]
    else:
        title = "拆分身份 · " + row.receipt["plan"]["original"]["attributes"]["display_name"]
    return UndoEntry(change_id=row.request_id, title=title)


async def history(graph):
    """Only original, unconsumed operations are candidates."""
    await graph.project()
    rows = await graph.db.scalars(undo_candidates(graph).limit(UNDO_LIMIT))
    return [_entry(row) for row in rows]


async def _relation(graph, original, result, dependencies):
    before = StoryRelation.model_validate(original)
    latest = await graph.db.scalar(select(Edge.receipt).where(
        Edge.project_id == graph.project_id, Edge.relation_id == original["id"],
    ).order_by(Edge.revision.desc()).limit(1))
    item = UndoItem(id=before.id, originals=[before], current=[latest] if latest else [],
                    identities=[], results=[], status="ready", reason="恢复原关系及全部限定")
    try:
        if not latest or not latest["confirmed_setting"] and latest["request_id"] != result["request_id"]:
            raise HTTPException(409, "关联已再次解除")
        if any(latest[field] != original[field] for field in ("source_id", "target_id")):
            raise HTTPException(409, "端点归属已变化，请先核对身份迁移")
        await check_restoration(graph, before)
        for key in (before.source_id, before.target_id):
            endpoint = await report(graph, "identity", key)
            fact = next(f for f in endpoint.items if f.field == "identity")
            dependencies.append(fact.model_dump(mode="json"))
            if fact.pending or fact.blocked:
                raise HTTPException(409, "端点存在待核对或排除决定")
        if latest["confirmed_setting"]:
            evidence = await report(graph, "relation", before.id)
            dependencies.append(evidence.model_dump(mode="json"))
            if any(f.pending or f.blocked for f in evidence.items):
                raise HTTPException(409, "请先核对关系依据与排除决定")
            if latest["request_id"] != result["request_id"] or any(
                    len(f.groups) > 1 or f.changes or f.reviews for f in evidence.items):
                item.status, item.reason = "choice", "关系或依据已修改，选中将以原值替换当前决定"
    except HTTPException as error:
        item.status, item.reason = "blocked", str(error.detail)
    return item


async def _plan(graph, key):
    # Older projects may have more than 30 snapshots before the next write.
    recent = undo_candidates(graph).with_only_columns(StoryChange.sequence).limit(UNDO_LIMIT).subquery()
    row = await graph.db.scalar(select(StoryChange).join(recent, StoryChange.sequence == recent.c.sequence)
                                .where(StoryChange.request_id == str(key)))
    if not row:
        raise HTTPException(404, "该操作已不可撤销，请手工核对并修订当前资料")
    dependencies = []
    data = row.receipt
    if row.operation == "relations":
        items = [await _relation(graph, original, result, dependencies)
                 for original, result in zip(data["originals"], data["results"])]
    elif row.operation == "links":
        items = [UndoItem(id=row.request_id, status="ready", reason="仅恢复关联，已撤回的出处仍需重新核对",
                          identities=[], results=[], originals=[], current=[])]
    else:
        items = [await ownership_item(graph, row, dependencies)]
    if row.restore.get("moved"):
        await story_link_undo.inspect_moves(graph, row, items[0], dependencies)
    basis = fingerprint([row.request_id, dependencies, [item.model_dump(mode="json") for item in items]])
    return row, UndoPreview(**_entry(row).model_dump(), items=items, basis=basis)


async def preview(graph, key):
    """Re-read only the decisions and references involved in this operation."""
    await graph.project(lock=True)
    return (await _plan(graph, key))[1]


def _restore_edge(graph, original, current):
    data = original.model_dump(mode="json")
    data.update(revision=current.revision + 1, request_id=str(uuid4()), migrated=True,
                evidence_start=original.evidence_start or original.revision, restored_from=original.revision)
    graph.db.add(Edge(project_id=graph.project_id, relation_id=data["id"], request_id=data["request_id"],
                      source_id=data["source_id"], target_id=data["target_id"],
                      revision=data["revision"], receipt=data))


async def commit(graph, command):
    """Bind explicit choices to current values and consume the original exactly once."""
    prior = await replay(graph, "undo", command)
    if prior:
        return UndoReceipt.model_validate(prior)
    row, plan = await _plan(graph, command.change_id)
    chosen = [item for item in plan.items if item.id in command.selected]
    if plan.basis != command.basis or len(chosen) != len(command.selected) or any(
            item.status == "blocked" for item in chosen):
        raise HTTPException(409, "资料、依据或选择已变化，请重新预览")
    for item in chosen:
        if item.identities:
            await restore_owners(graph, row, item)
        for original, current in zip(item.originals, item.current):
            if original.request_id != current.request_id:
                _restore_edge(graph, original, current)
        if row.restore.get("moved"):
            await story_link_undo.restore(graph, row)
    # Trim legacy overflow before consuming a slot so expired entries cannot return.
    await expire_undo(graph)
    row.restore = None
    receipt = UndoReceipt(**command.model_dump(), project_id=graph.project_id,
                          retained=[item.id for item in plan.items if item not in chosen])
    await record(graph, "undo", command, receipt, None)
    return receipt

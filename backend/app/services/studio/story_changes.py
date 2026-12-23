"""Batch relation edits use the same project lock and validation as single edits."""
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import select

from app.models import StoryDecision, StoryRelationDecision as Decision
from app.schemas.studio.story_changes import RelationImpact, StoryChangeReceipt, StoryPreview
from app.schemas.studio.story_relations import RelationSetting, RelationWrite, StoryRelation
from app.services.studio.story_change_log import fingerprint, record, replay
from app.services.studio.story_evidence import report
from app.services.studio.story_reviews import protect_relation, unsupported_relation


async def _impact(graph, edit):
    row = await graph.db.scalar(select(Decision.receipt).where(
        Decision.project_id == graph.project_id, Decision.relation_id == str(edit.relation_id),
    ).order_by(Decision.revision.desc()).limit(1))
    if not row or not row["confirmed_setting"]:
        raise HTTPException(404, f"关系不存在或已解除：{edit.relation_id}")
    if await graph.db.scalar(select(Decision.request_id).where(
            Decision.project_id == graph.project_id, Decision.request_id == row["request_id"],
            unsupported_relation(graph.project_id))):
        raise HTTPException(409, f"请先核对关系及两端身份的依据：{edit.relation_id}")
    before = StoryRelation.model_validate(row)
    if edit.scope == before.scope:
        raise HTTPException(409, f"范围未变化：{before.scope}")
    people = await graph.db.scalars(graph.current_receipts().where(
        StoryDecision.identity_id.in_([row["source_id"], row["target_id"]])))
    endpoints = {person["id"]: person["attributes"]["display_name"] for person in people}
    if len(endpoints) != 2:
        raise HTTPException(409, "关系端点已变化，请核对")
    evidence = await report(graph, "relation", edit.relation_id)
    if any(fact.pending for fact in evidence.items):
        raise HTTPException(409, f"请先核对待复核的限定：{edit.relation_id}")
    return RelationImpact(before=before, after=edit, facts=evidence.items, endpoints=endpoints)


async def preview(graph, proposal):
    """Keep reads consistent and include the selected scope in the reviewed basis."""
    await graph.project(lock=True)
    items = [await _impact(graph, edit) for edit in proposal.items]
    selection = fingerprint([edit.model_dump(mode="json") for edit in proposal.items])
    return StoryPreview(items=items, basis={
        str(item.before.id): fingerprint([selection, item.model_dump(mode="json")]) for item in items
    })


async def _apply(graph, item):
    before = item.before
    values = before.model_dump(include=set(RelationSetting.model_fields))
    values.update(request_id=uuid4(), scope=item.after.scope or before.scope)
    change = RelationWrite(**values, relation_id=before.id, expected_revision=before.revision)
    if not item.after.unlink:
        return await graph.save_relation(change)
    await protect_relation(graph.db, graph.project_id, change)
    # A non-confirmed latest revision removes both traversal directions without
    # deleting the original source or recycling its business identifier.
    result = before.model_copy(update={"request_id": change.request_id, "revision": before.revision + 1,
                                       "confirmed_setting": False, "evidence_start": None})
    graph.db.add(Decision(project_id=graph.project_id, request_id=str(result.request_id),
                          relation_id=str(result.id), source_id=str(result.source_id),
                          target_id=str(result.target_id), revision=result.revision,
                          receipt=result.model_dump(mode="json")))
    await graph.db.flush()
    return result


async def commit(graph, command):
    """Recheck before writing. A failed decision rolls back the whole selection."""
    prior = await replay(graph, "relations", command)
    if prior:
        return StoryChangeReceipt.model_validate(prior)
    plan = await preview(graph, command)
    if plan.basis != command.basis:
        changed = [f"{item.before.scope}（{item.before.id}）" for item in plan.items
                   if command.basis.get(str(item.before.id)) != plan.basis[str(item.before.id)]]
        raise HTTPException(409, "选择、关系或依据已变化，请重新预览：" + "、".join(changed))
    # Free selected links first so a replacement may use their former scope.
    results = {}
    for item in sorted(plan.items, key=lambda item: not item.after.unlink):
        results[item.before.id] = await _apply(graph, item)
    receipt = StoryChangeReceipt(project_id=graph.project_id, request_id=command.request_id,
                                 originals=[item.before for item in plan.items],
                                 results=[results[item.before.id] for item in plan.items])
    await record(graph, "relations", command, receipt, {
        "relations": [{"before": str(item.before.request_id), "after": str(results[item.before.id].request_id)}
                      for item in plan.items],
    })
    return receipt

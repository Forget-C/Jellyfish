"""Restore one linked set of identity decisions and the exact edges it moved."""
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import delete

from app.models import StoryDecision, StoryEvidence
from app.models.story_evidence import StorySourceChange
from app.schemas.studio.story_identities import StoryIdentity
from app.schemas.studio.story_merge import MergePreview
from app.schemas.studio.story_undo import UndoItem
from app.schemas.studio.story_splits import SplitTarget
from app.services.studio.story_evidence import report
from app.services.studio.story_merge import distinguish
from app.services.studio.story_splits import preview


async def ownership_item(graph, row, dependencies):
    """A changed owner cannot be separated safely from its roles, evidence or redirects."""
    data = row.receipt
    if row.operation == "roles":
        people = [row.restore["owner"], row.restore["destination"]]
        results = [data["owner"], data["destination"]]
        edges = []
    elif row.operation == "merge":
        plan = row.restore
        people = [plan["keep"], plan["absorb"], *plan["previous"]]
        results = [data["result"]]
        edges = plan["relations"]
    else:
        people = [data["plan"]["original"]]
        results = data["results"]
        edges = [link["before"] for link in data["plan"]["links"]]
    ids = [person["id"] for person in results]
    current = list(await graph.db.scalars(graph.current_receipts().where(StoryDecision.identity_id.in_(ids))))
    owners = {person["id"]: StoryIdentity.model_validate(person) for person in current}
    item = UndoItem(id=row.request_id, identities=people, results=current, originals=edges,
                    current=data.get("relations", []), status="ready", reason="身份、角色、出处与迁移关系共同恢复")
    if "moved" not in row.restore and ((row.operation == "merge" and row.restore.get("chapters")) or (
            row.operation == "split" and data["plan"].get("chapters"))):
        item.status, item.reason = "blocked", "涉及正式章节关联，请先核对关联和依据，不能仅恢复项目身份"
        return item
    if len(owners) != len(ids) or not row.restore.get("ownership"):
        item.status, item.reason = "blocked", "身份已合并或缺少原始核对记录，请手工纠正"
        return item
    snapshots = [await preview(graph, SplitTarget(identity_id=key)) for key in ids]
    state = [snapshot.basis for snapshot in snapshots]
    dependencies.extend(state)
    if state != row.restore["ownership"]:
        item.current = list({link.before.id: link.before for snapshot in snapshots
                             for link in snapshot.links}.values())
        item.status, item.reason = "blocked", "归属、关系、依据或排除决定已变化，不能覆盖后续修改"
    return item


async def _restore_distinctions(graph, plan):
    # Revoke only constraints that were introduced by this merge.
    keep, absorb = plan.evidence[:2]
    current = await report(graph, "identity", keep.subject_id)
    original = {(r.subject_id, r.peer_id) for r in keep.distinctions}
    for entry in current.distinctions:
        if (entry.subject_id, entry.peer_id) not in original:
            await distinguish(graph, entry.subject_id, entry.peer_id, entry, "revoke")
    for entry in absorb.distinctions:
        await distinguish(graph, entry.subject_id, entry.peer_id, entry, "distinct")


async def restore_owners(graph, row, item):
    """Append revisions for the original owners. Retire split IDs as traceable redirects."""
    originals = {person.id: person for person in item.identities}
    ids = set(originals).union(person.id for person in item.results)
    current = list(await graph.db.scalars(graph.current_receipts(include_merged=True).where(
        StoryDecision.identity_id.in_(ids))))
    if len(current) != len(ids):
        raise HTTPException(409, "原编号已变化")
    for person in current:
        old = originals.get(person["id"])
        if old and old.request_id == person["request_id"]:
            continue
        data = old.model_dump(mode="json") if old else {**person, "merged_into": item.identities[0].id}
        data.update(request_id=str(uuid4()), revision=person["revision"] + 1)
        graph.db.add(StoryDecision(project_id=graph.project_id, request_id=data["request_id"],
                                   identity_id=data["id"], revision=data["revision"], receipt=data))
    await graph.db.flush()
    if row.operation == "merge":
        # These rows are generated copies only. Original submitted groups, changes
        # and the historical merge receipt remain untouched.
        for name, model in (("groups", StoryEvidence), ("withdrawals", StorySourceChange)):
            ids = row.restore["copies"][name]
            if ids:
                await graph.db.execute(delete(model).where(model.project_id == graph.project_id,
                                                           model.request_id.in_(ids)))
        await _restore_distinctions(graph, MergePreview.model_validate(row.restore))

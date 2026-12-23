"""Reallocate stage material without moving graph endpoints or production assets."""
from uuid import uuid4

from fastapi import HTTPException

from app.core.story_relations import relations
from app.models import StoryDecision
from app.schemas.studio.story_identities import RoleNote, StoryQuery, StoryRole
from app.schemas.studio.story_relations import DirectQuery
from app.schemas.studio.story_role_change import RoleItem, RolePreview, RoleReceipt
from app.services.studio.relation_query import matching
from app.services.studio.story_change_log import fingerprint, record, replay
from app.services.studio.story_evidence import report
from app.services.studio.story_splits import ownership_state


def _role(person, key):
    for role in person.roles:
        if role.id == str(key):
            return role
    raise HTTPException(422, "所选角色不属于当前身份")


async def _person(graph, key):
    person = (await graph.identities(StoryQuery(identity_id=key))).items[0]
    if person.merged_into or person.removed:
        raise HTTPException(409, "身份已合并或移除，请重新选择")
    return person


def _material(role, action):
    options = ["target", "pending"]
    if action == "split":
        options.insert(0, "source")
    fields = [("identification", "辨识说明", role.identification), ("plot_scope", "剧情范围", role.plot_scope)]
    if action == "merge":
        fields.append(("stage", "原阶段", f"{role.name} · {role.stage}"))
    fields.extend((f"trait-{i}", "特征", value) for i, value in enumerate(role.traits))
    items = [RoleItem(key=key, label=label, value=value, evidence=role.evidence, decision=role.decision_id,
                      options=options) for key, label, value in fields if value]
    # Keep the evidence of an imported trait attached on subsequent corrections.
    bound = set()
    for i, note in enumerate(role.notes):
        related = next((item for item in items if item.key not in bound and not item.key.startswith("note-")
                        and item.label == note.label and item.value == note.value), None)
        if related and not note.pending:
            bound.add(related.key)
            related.decision, related.evidence = note.decision, note.evidence
            continue
        items.append(RoleItem(**note.model_dump(exclude={"key"}), key=f"note-{i}", options=options))
    return items


async def _references(graph, plan, action):
    """Free-text qualifiers do not prove a stage assignment. Bind the source revision."""
    seen = set()
    for person in (plan.owner, plan.destination):
        if not person:
            continue
        for paused in (False, True):
            query = matching(graph.project_id, DirectQuery(identity=person.id), paused=paused)
            for row in await graph.db.scalars(query):
                if row["id"] in seen:
                    continue
                seen.add(row["id"])
                options = ["identity", "pending"]
                if not paused:
                    if action == "split":
                        options.append("source")
                    if not plan.destination or plan.destination.id in (row["source_id"], row["target_id"]):
                        options.append("target")
                direction = relations()[row["semantic"]].forward
                values = [row["source_id"], direction, row["target_id"], row["scope"], row.get("condition"),
                          row.get("position"), row.get("start_year"), row.get("end_year")]
                support = await report(graph, "relation", row["id"])
                plan.items.append(RoleItem(
                    key=row["id"], label="暂停的关系限定" if paused else "关系限定",
                    value=" · ".join(str(v) for v in values if v is not None), evidence=row["evidence"],
                    decision=row["request_id"], options=options, support=support))


async def preview(graph, proposal):
    """Bind both owners and their actual incident relations under the project lock."""
    await graph.project(lock=True)
    owner = await _person(graph, proposal.owner)
    role = _role(owner, proposal.role)
    destination = None
    if proposal.action == "move":
        if not proposal.target or proposal.target == proposal.owner:
            raise HTTPException(422, "请明确选择另一身份")
        destination = await _person(graph, proposal.target)
    elif proposal.action == "merge":
        if _role(owner, proposal.target) == role:
            raise HTTPException(422, "不能合并同一角色")
    elif proposal.target:
        raise HTTPException(422, "拆分将创建新角色")
    plan = RolePreview(owner=owner, destination=destination, items=_material(role, proposal.action))
    await _references(graph, plan, proposal.action)
    plan.basis = fingerprint([str(proposal.role), proposal.action, str(proposal.target), plan.model_dump(mode="json")])
    return plan


def _save(graph, person):
    person.revision += 1
    person.request_id = str(uuid4())
    graph.db.add(StoryDecision(project_id=graph.project_id, request_id=person.request_id,
                               identity_id=person.id, revision=person.revision, receipt=person.model_dump()))


def _assign(role, item, pending):
    if not pending and item.label == "特征":
        role.traits.append(item.value)
    elif not pending and item.key in ("plot_scope", "identification") and not getattr(role, item.key):
        setattr(role, item.key, item.value)
    scalar = item.key in ("plot_scope", "identification")
    stored = item.label == "特征" or (scalar and getattr(role, item.key) == item.value)
    if pending or not stored or role.evidence != item.evidence:
        role.notes.append(RoleNote(**item.model_dump(include=set(RoleNote.model_fields) - {"pending"}), pending=pending))


def _apply(plan, command):
    owner = plan.owner
    source = _role(owner, command.role)
    source.traits, source.notes, source.identification, source.plot_scope = [], [], None, None
    extra = (command.name, command.stage, command.evidence)
    if command.action == "split":
        if not all(extra):
            raise HTTPException(422, "请填写新角色名称、阶段和依据")
        target = StoryRole(id=str(uuid4()), identity_id=owner.id, name=command.name, stage=command.stage,
                           evidence=command.evidence, confirmation="pending", decision_id=str(command.request_id),
                           created_by_decision=str(command.request_id))
        owner.roles.append(target)
    else:
        if any(extra):
            raise HTTPException(422, "只有拆分可新增角色")
        owner.roles.remove(source)
        if plan.destination:
            target = source
            target.identity_id = plan.destination.id
            plan.destination.roles.append(target)
        else:
            target = _role(owner, command.target)
    source.decision_id = target.decision_id = str(command.request_id)
    for item in plan.items:
        choice = command.choices[item.key]
        if choice != "identity":
            recipient = source if choice == "source" or (choice == "pending" and command.action == "split") else target
            _assign(recipient, item, choice == "pending")


async def commit(graph, command):
    """Validate every choice before appending either revision and its replay receipt."""
    prior = await replay(graph, "roles", command)
    if prior:
        return RoleReceipt.model_validate(prior)
    plan = await preview(graph, command)
    if command.basis != plan.basis:
        raise HTTPException(409, "角色或关系依据已变化，请重新预览")
    if set(command.choices) != {item.key for item in plan.items} or any(
            command.choices[item.key] not in item.options for item in plan.items):
        raise HTTPException(422, "请逐项核对阶段归属")
    restore = plan.model_dump(mode="json", include={"owner", "destination"}) if plan.destination else None
    _apply(plan, command)
    _save(graph, plan.owner)
    if plan.destination:
        _save(graph, plan.destination)
        restore["ownership"] = await ownership_state(graph, [plan.owner, plan.destination])
    receipt = RoleReceipt(request_id=command.request_id, owner=plan.owner, destination=plan.destination)
    await record(graph, "roles", command, receipt, restore)
    return receipt

"""Combine current settings while retaining immutable decision and source references."""
from uuid import UUID, uuid4

from fastapi import HTTPException

from app.core.story_relations import relations
from app.core.story_attributes import attributes, validate
from app.models import StoryDecision, StoryEvidence
from app.models.story_evidence import StorySourceChange
from app.schemas.studio.story_evidence import ReviewWrite, SourceReceipt
from app.schemas.studio.story_identities import StoryIdentity, StoryQuery
from app.schemas.studio.story_merge import MergePreview, MergeReceipt
from app.schemas.studio.story_relations import DirectQuery, RelationSetting, StoryRelation
from app.services.studio.story_splits import ownership_state
from app.services.studio.story_relations import migrate_relation
from app.services.studio.relation_query import matching
from app.services.studio import story_chapter_links
from app.services.studio.story_change_log import fingerprint, record, replay
from app.services.studio.story_evidence import report, review_fact


def _key(fact):
    return fact.field, fact.value, fact.condition, fact.statement


def _fields(left, right):
    return {**attributes(left.attributes["kind"]), **attributes(right.attributes["kind"])}


async def preview(graph, pair):
    """Bind all affected values and source states, leaving unrelated edits independent."""
    await graph.project(lock=True)
    if pair.keep == pair.absorb:
        raise HTTPException(422, "请选择两个不同身份")
    left, right = [(await graph.identities(StoryQuery(identity_id=key))).items[0]
                   for key in (pair.keep, pair.absorb)]
    if left.merged_into or right.merged_into or left.removed or right.removed:
        raise HTTPException(409, "身份已合并或移除，请核对当前主体")
    previous = await graph.db.scalars(graph.current_receipts(include_merged=True).where(
        StoryDecision.receipt["merged_into"].as_string().in_([left.id, right.id])))
    fields = _fields(left, right)
    single = {item.field: _key(item) for item in left.facts
              if item.field in fields and not fields[item.field].multiple}
    conflicts = [item.field for item in right.facts if item.field in single and single[item.field] != _key(item)]
    evidence = [await report(graph, "identity", key) for key in (pair.keep, pair.absorb)]
    shared = {_key(item): item.id for item in left.facts}
    same = {item.id: shared[_key(item)] for item in right.facts if _key(item) in shared}
    plan = MergePreview(same_facts=same, readings={}, keep=left, absorb=right, previous=list(previous), evidence=evidence,
                        conflicts=conflicts, blockers=[], relations=[], duplicates={}, endpoints={})
    plan.chapters = await story_chapter_links.links(graph, {left.id, right.id, *(p.id for p in plan.previous)})
    if len({row.index for row in plan.chapters}) < len(plan.chapters):
        plan.blockers.append("同章存在独立身份，请先核对章内关联，不能借项目合并绕过区分")
    await _edges(graph, plan)
    catalog = relations()
    plan.readings = {edge.semantic: catalog[edge.semantic].forward for edge in plan.relations}
    if any(pair.keep in (r.subject_id, r.peer_id) for r in evidence[1].distinctions):
        plan.blockers.append("这两个身份已经明确区分，请先核对原决定")
    for entry in evidence:
        for fact in entry.items:
            if fact.blocked or fact.pending:
                plan.blockers.append(f"请先核对排除或待复核的事实：{fact.field} · {fact.value}")
    plan.basis = fingerprint(plan.model_dump(mode="json"))
    return plan


def _redirect(plan, edge):
    def resolve(key):
        return UUID(plan.keep.id) if str(key) == plan.absorb.id else key

    source, target = resolve(edge.source_id), resolve(edge.target_id)
    if edge.symmetric and source > target:
        source, target = target, source
    return edge.model_copy(update={"source_id": source, "target_id": target})


async def _edges(graph, plan):
    """Include suspended edges. Compare all declared qualifiers in canonical direction."""
    seen = {}
    keys = set()
    fields = set(RelationSetting.model_fields) - {"request_id", "evidence", "confirmed_setting"}
    for person in (plan.keep, plan.absorb):
        for paused in (False, True):
            query = matching(graph.project_id, DirectQuery(identity=person.id), paused=paused)
            for row in await graph.db.scalars(query):
                if row["id"] in keys:
                    continue
                keys.add(row["id"])
                edge = StoryRelation.model_validate(row)
                plan.relations.append(edge)
                plan.evidence.append(await report(graph, "relation", edge.id))
                after = _redirect(plan, edge)
                if after.source_id == after.target_id:
                    plan.blockers.append(f"合并会造成关系自环：{edge.evidence}")
                key = fingerprint(after.model_dump(mode="json", include=fields))
                if key in seen:
                    plan.duplicates[row["id"]] = seen[key]
                seen[key] = seen.get(key, row["id"])
    endpoints = {str(k) for edge in plan.relations for k in (edge.source_id, edge.target_id)}
    if endpoints:
        people = await graph.db.scalars(graph.current_receipts().where(StoryDecision.identity_id.in_(endpoints)))
        plan.endpoints = {p["id"]: p["attributes"]["display_name"] for p in people}


def _move_edges(graph, plan, copies):
    """A redirect is not new evidence. Retire redundant edges without losing their supports."""
    reports = {str(r.subject_id): r for r in plan.evidence[2:]}
    results = []
    for before in plan.relations:
        edge = _redirect(plan, before)
        duplicate = plan.duplicates.get(str(edge.id))
        if duplicate:
            target = {item.field: item.id for item in reports[duplicate].items}
            mapping = {item.id: target[item.field] for item in reports[str(edge.id)].items}
            _supports(graph, "relation", duplicate, plan.evidence, mapping, copies)
            edge = before.model_copy(update={"confirmed_setting": False})
        if before != edge:
            edge = migrate_relation(graph, before, edge)
        results.append(edge)
    return results


def _combine(plan, choices):
    """Keep fact and role IDs. A selected scalar replaces only its own field."""
    left, right = plan.keep, plan.absorb
    fields = _fields(left, right)
    facts, values, states, matches, duplicates = [], {}, {}, {}, {}
    for side, person in (("keep", left), ("absorb", right)):
        for fact in person.facts:
            if choices.get(fact.field, side) != side:
                continue
            key = _key(fact) if fact.field != "identity" else "identity"
            if key in matches:
                duplicates[fact.id] = matches[key]
                continue
            matches[key] = fact.id
            facts.append(fact)
            if fact.field == "identity":
                continue
            if fields[fact.field].multiple:
                values.setdefault(fact.field, []).append(fact.value)
            else:
                values[fact.field] = fact.value
            if fields[fact.field].kinds and not fields[fact.field].required:
                states.setdefault(fact.field, []).append(fact.statement)
    if validate(values).errors:
        raise HTTPException(409, "所选类型无法保留全部属性，请先调整分类")
    roles = left.roles + [role.model_copy(update={"identity_id": left.id}) for role in right.roles]
    return StoryIdentity(project_id=left.project_id, id=left.id, revision=left.revision + 1,
                         request_id=str(uuid4()), facts=facts, attributes=values, roles=roles,
                         statements={k: v for k, v in states.items() if any(s != "affirmed" for s in v)}), duplicates


def _save(graph, person):
    graph.db.add(StoryDecision(project_id=graph.project_id, request_id=person.request_id,
                               identity_id=person.id, revision=person.revision, receipt=person.model_dump()))


def _supports(graph, kind, subject, reports, duplicates, copies):
    """Copy complete groups only. Never split a joint source into independent votes."""
    facts = {item.id: item for entry in reports for item in entry.items}
    for old, new in duplicates.items():
        target = facts[new]
        origin = facts[old]
        common = {ref for group in target.groups for ref in group.sources}.intersection(
            ref for group in origin.groups for ref in group.sources)
        if common.intersection(set(origin.withdrawn) ^ set(target.withdrawn)):
            raise HTTPException(409, "相同出处的撤回状态不一致，请先核对")
        for source in origin.withdrawn:
            if source in target.withdrawn:
                continue
            change = SourceReceipt(subject_id=subject, kind=kind, request_id=uuid4(), fact_id=new,
                                   source=source, withdrawn=True, expected_count=len(target.changes),
                                   pending=False, blocked=False)
            target.changes.append(change)
            target.withdrawn.append(source)
            copies["withdrawals"].append(str(change.request_id))
            graph.db.add(StorySourceChange(project_id=graph.project_id, request_id=str(change.request_id),
                                           fact_id=new, sequence=len(target.changes),
                                           receipt=change.model_dump(mode="json")))
        for group in origin.groups:
            if any(group.stance == prior.stance and set(group.sources) == set(prior.sources)
                   for prior in target.groups):
                continue
            target.groups.append(group)
            copies["groups"].append(str(uuid4()))
            graph.db.add(StoryEvidence(project_id=graph.project_id, request_id=copies["groups"][-1], kind=kind,
                                       subject_id=subject, fact_id=new, receipt=group.model_dump(mode="json")))


async def distinguish(graph, subject, peer, prior, action):
    current = await report(graph, "identity", subject)
    if action == "distinct" and any(peer in (r.subject_id, r.peer_id) for r in current.distinctions):
        return
    fact = next(item for item in current.items if item.field == "identity")
    await review_fact(graph, "identity", subject, ReviewWrite(
        request_id=uuid4(), fact_id=fact.id, action=action, expected_count=len(fact.reviews),
        peer_id=peer, reason=prior.reason, scope=prior.scope,
    ))


async def _move_distinctions(graph, plan):
    """Rebind both incoming and outgoing constraints while both IDs still exist."""
    for item in plan.evidence[1].distinctions:
        await distinguish(graph, item.subject_id, item.peer_id, item, "revoke")
        subject, peer = item.subject_id, item.peer_id
        if str(subject) == plan.absorb.id:
            subject = UUID(plan.keep.id)
        else:
            peer = UUID(plan.keep.id)
        await distinguish(graph, subject, peer, item, "distinct")


async def commit(graph, command):
    """Append active and redirected revisions in the same transaction as the receipt."""
    prior = await replay(graph, "merge", command)
    if prior:
        return MergeReceipt.model_validate(prior)
    plan = await preview(graph, command)
    if command.basis != plan.basis:
        raise HTTPException(409, "资料或引用已变化，请重新预览")
    if plan.blockers or set(command.choices) != set(plan.conflicts):
        raise HTTPException(409, "请先处理阻断项并逐项选择保留值")
    result, duplicates = _combine(plan, command.choices)
    restore = plan.model_dump(mode="json")
    copies = {"groups": [], "withdrawals": []}
    _supports(graph, "identity", result.id, plan.evidence, duplicates, copies)
    await _move_distinctions(graph, plan)
    _save(graph, result)
    for person in [plan.absorb, *plan.previous]:
        if person.merged_into != result.id:
            _save(graph, person.model_copy(update={"merged_into": result.id, "revision": person.revision + 1,
                                                   "request_id": str(uuid4())}))
    receipt = MergeReceipt(request_id=command.request_id, result=result, absorbed=plan.absorb,
                           relations=_move_edges(graph, plan, copies), duplicates={**duplicates, **plan.duplicates},
                           endpoints=plan.endpoints)
    moved = await story_chapter_links.migrate(graph, plan.chapters, {r.id: result.id for r in plan.chapters},
                                      {result.id: result}, duplicates)
    restore.update(moved=moved, copies=copies, ownership=await ownership_state(graph, [result]))
    await record(graph, "merge", command, receipt, restore)
    return receipt

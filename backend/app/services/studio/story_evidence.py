"""Project decision provenance, separate from formal story traversal."""
from uuid import UUID, uuid5

from fastapi import HTTPException
from sqlalchemy import or_, select

from app.models import StoryEvidence, StoryReview, StoryDecision, StoryRelationDecision
from app.schemas.studio.story_evidence import DecisionRef, EvidenceFact, EvidenceGroup, EvidenceReport, EvidenceWrite, Subject, ReviewReceipt, ReviewWrite
from app.schemas.studio.story_identities import StoryFact
from app.services.studio.story_identities import ProjectStoryGraph


async def _facts(graph, kind, subject_id):
    """Read the current revision only. Equivalent assertions keep their original fact IDs."""
    model, key = ((StoryDecision, StoryDecision.identity_id) if kind == "identity"
                  else (StoryRelationDecision, StoryRelationDecision.relation_id))
    row = await graph.db.scalar(select(model.receipt).where(
        model.project_id == graph.project_id, key == str(subject_id),
    ).order_by(model.revision.desc()).limit(1))
    if not row:
        raise HTTPException(404, "未找到本项目的设定")
    if kind == "identity":
        facts = [StoryFact.model_validate(item) for item in row["facts"]]
    else:
        decisions = [row["request_id"]]
        if row.get("evidence_start"):
            decisions = list(await graph.db.scalars(select(model.request_id).where(
                model.project_id == graph.project_id, key == str(subject_id),
                model.revision.between(row["evidence_start"], row["revision"]),
            ).order_by(model.revision)))
        facts = [StoryFact(id=str(uuid5(UUID(decisions[0]), field)), field=field,
                           value=str(row[field]), decision_id=decisions[0])
                 for field in ("semantic", "term", "kinship_type", "scope", "position", "start_year", "end_year", "condition")
                 if row.get(field) is not None]
    result = [EvidenceFact(**fact.model_dump(), scope=row.get("scope", "项目设定"), groups=[
        EvidenceGroup(stance="support", sources=[DecisionRef(kind=kind, request_id=key)
                                                   for key in [fact.decision_id, *fact.sources]])
    ]) for fact in facts]
    if kind == "relation":
        for item in result:
            item.groups.extend(EvidenceGroup(stance="support", sources=[DecisionRef(kind=kind, request_id=source)])
                               for source in decisions[1:])
    return result


async def _decisions(graph, refs):
    """Restrict lookup to immutable original receipts in the current project."""
    result = []
    for kind, model in (("identity", StoryDecision), ("relation", StoryRelationDecision)):
        ids = {str(ref.request_id) for ref in refs if ref.kind == kind}
        if not ids:
            continue
        rows = (await graph.db.scalars(select(model.receipt).where(
            model.project_id == graph.project_id, model.request_id.in_(ids),
        ).order_by(model.request_id))).all()
        if len(rows) != len(ids):
            raise HTTPException(404, "无法查证本项目的原始决定，请核对出处")
        result.extend(rows)
    return result


async def report(graph: ProjectStoryGraph, kind: Subject, subject_id: UUID) -> EvidenceReport:
    """Resolve all references without counting a shared source twice."""
    await graph.project()
    items = await _facts(graph, kind, subject_id)
    by_id = {item.id: item for item in items}
    rows = await graph.db.scalars(select(StoryEvidence).where(
        StoryEvidence.project_id == graph.project_id, StoryEvidence.kind == kind,
        StoryEvidence.subject_id == str(subject_id), StoryEvidence.fact_id.in_(by_id.keys()),
    ).order_by(StoryEvidence.request_id))
    for row in rows:
        by_id[row.fact_id].groups.append(EvidenceGroup.model_validate(row.receipt))
    refs = {source for item in items for group in item.groups for source in group.sources}
    history, distinctions = [], {}
    criteria = StoryReview.subject_id == str(subject_id)
    if kind == "identity":
        criteria = or_(criteria, StoryReview.receipt["peer_id"].as_string() == str(subject_id))
    reviews = await graph.db.scalars(select(StoryReview).where(
        StoryReview.project_id == graph.project_id, StoryReview.kind == kind, criteria,
    ).order_by(StoryReview.sequence))
    for row in reviews:
        review = ReviewReceipt.model_validate(row.receipt)
        if review.peer_id:
            pair = (review.subject_id, review.peer_id)
            if review.action == "distinct":
                distinctions[pair] = review
            else:
                distinctions.pop(pair, None)
        if row.fact_id in by_id:
            by_id[row.fact_id].reviews.append(review)
            by_id[row.fact_id].blocked = row.blocked
        elif row.subject_id == str(subject_id):
            history.append(review)
    return EvidenceReport(history=history, distinctions=list(distinctions.values()), project_id=graph.project_id,
                          subject_id=subject_id, items=items,
                          decisions=await _decisions(graph, refs))


async def attach(graph: ProjectStoryGraph, kind: Subject, subject_id: UUID, change: EvidenceWrite) -> EvidenceWrite:
    """Serialize replay and overlap checks against the project's latest committed state."""
    await graph.project(lock=True)
    payload = change.model_dump(mode="json")
    previous = await graph.db.scalar(select(StoryEvidence).where(
        StoryEvidence.project_id == graph.project_id, StoryEvidence.request_id == str(change.request_id),
    ).with_for_update())
    if previous:
        if previous.kind != kind or previous.subject_id != str(subject_id) or previous.receipt != payload:
            raise HTTPException(409, "请求标识已用于其他依据组")
        return change
    current = await report(graph, kind, subject_id)
    fact = next((item for item in current.items if item.id == str(change.fact_id)), None)
    if not fact:
        raise HTTPException(409, "事实已变化，请重新核对")
    used = {source for group in fact.groups for source in group.sources}
    if used.intersection(change.sources):
        raise HTTPException(409, "同一事实已引用该决定，不能重复计证")
    await _decisions(graph, change.sources)
    graph.db.add(StoryEvidence(project_id=graph.project_id, request_id=str(change.request_id),
                               subject_id=str(subject_id), kind=kind, fact_id=str(change.fact_id), receipt=payload))
    await graph.db.flush()
    return change


async def review_fact(graph: ProjectStoryGraph, kind: Subject, subject_id: UUID, change: ReviewWrite) -> ReviewReceipt:
    """Only an explicit resolution can replace a previous blocking assessment."""
    await graph.project(lock=True)
    previous = await graph.db.scalar(select(StoryReview).where(
        StoryReview.project_id == graph.project_id, StoryReview.request_id == str(change.request_id),
    ).with_for_update())
    if previous:
        saved = ReviewReceipt.model_validate(previous.receipt)
        original = saved.model_dump(include=set(ReviewWrite.model_fields))
        if previous.kind != kind or saved.subject_id != subject_id or original != change.model_dump():
            raise HTTPException(409, "请求标识已用于其他核对决定")
        return saved
    current = await report(graph, kind, subject_id)
    fact = next((item for item in current.items if item.id == str(change.fact_id)), None)
    if not fact or len(fact.reviews) != change.expected_count:
        raise HTTPException(409, "原事实或核对决定已变化，请重新查证")
    if change.action == "distinct":
        if fact.field != "identity" or not change.peer_id or change.peer_id == subject_id:
            raise HTTPException(422, "请从身份成立事实选择另一个身份")
        await _facts(graph, "identity", change.peer_id)
        if any(change.peer_id in (item.subject_id, item.peer_id) for item in current.distinctions):
            raise HTTPException(409, "已明确区分这两个身份")
    elif change.peer_id:
        if change.action != "revoke" or fact.field != "identity":
            raise HTTPException(422, "仅明确区分身份或撤销区分时可以指定另一个身份")
        if not any(item.peer_id == change.peer_id for item in current.distinctions):
            raise HTTPException(409, "请从原决定所在身份撤销区分")
    if change.action == "phase" and change.scope == fact.scope:
        raise HTTPException(422, "分期需明确不同的适用条件")
    if change.action in ("conflict", "exclude") and change.scope != fact.scope:
        raise HTTPException(422, "请核对同一适用范围，其他阶段可选择分期")
    last = next((item.action for item in reversed(fact.reviews)
                 if not item.peer_id and item.action in ("exclude", "revoke", "revise")), None)
    if last == "exclude" and change.action in ("phase", "independent"):
        raise HTTPException(409, "已明确排除，请先修订或撤销排除决定")
    blocked = fact.blocked
    if change.action in ("conflict", "exclude"):
        blocked = True
    elif not change.peer_id and change.action in ("independent", "revise", "phase", "revoke"):
        blocked = False
    receipt = ReviewReceipt(**change.model_dump(), subject_id=subject_id,
                            original=StoryFact.model_validate(fact.model_dump()), blocked=blocked)
    graph.db.add(StoryReview(project_id=graph.project_id, request_id=str(change.request_id),
                             subject_id=str(subject_id), kind=kind, fact_id=fact.id, field=fact.field,
                             sequence=len(fact.reviews) + 1, blocked=blocked, receipt=receipt.model_dump(mode="json")))
    await graph.db.flush()
    return receipt

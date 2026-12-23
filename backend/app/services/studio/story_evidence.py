"""Project decision provenance, separate from formal story traversal."""
from uuid import UUID, uuid5

from fastapi import HTTPException
from sqlalchemy import select

from app.models import StoryEvidence, StoryDecision, StoryRelationDecision
from app.schemas.studio.story_evidence import DecisionRef, EvidenceFact, EvidenceGroup, EvidenceReport, EvidenceWrite, Subject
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
    return EvidenceReport(project_id=graph.project_id, subject_id=subject_id, items=items,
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

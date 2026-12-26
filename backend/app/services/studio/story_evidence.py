"""Project decision provenance, separate from formal story traversal."""
from __future__ import annotations

from typing import TYPE_CHECKING
from uuid import UUID, uuid5

from fastapi import HTTPException
from sqlalchemy import or_, select

from app.models.studio_projects import ChapterHistory
from app.models.story_evidence import StoryChapterSource, StoryPending, StorySourceChange
from app.models import StoryEvidence, StoryReview, StoryDecision, StoryRelationDecision
from app.schemas.studio.story_evidence import DecisionRef, EvidenceFact, EvidenceGroup, EvidenceReport, EvidenceWrite, Subject, ReviewReceipt, ReviewWrite, SourceReceipt, SourceWrite
from app.schemas.studio.story_identities import StoryFact
from app.schemas.studio.story_evidence import EvidenceQuery

if TYPE_CHECKING:
    from app.services.studio.story_identities import ProjectStoryGraph, ProjectStoryGraphReader, _ProjectReader


async def _facts(graph, kind, subject_id):
    """Read the current revision only. Equivalent assertions keep their original fact IDs."""
    model, key = ((StoryDecision, StoryDecision.identity_id) if kind == "identity"
                  else (StoryRelationDecision, StoryRelationDecision.relation_id))
    row = await graph.db.scalar(select(model.receipt).where(
        model.project_id == graph.project_id, key == str(subject_id),
    ).order_by(model.revision.desc()).limit(1))
    if not row or row.get("merged_into") or row.get("removed") or (kind == "relation" and not row["confirmed_setting"]):
        raise HTTPException(404, "未找到本项目的设定")
    if kind == "identity":
        facts = [StoryFact.model_validate(item) for item in row["facts"]]
    else:
        decisions = [row["request_id"]]
        if row.get("evidence_start"):
            # Follow restored ranges backwards. Intervening edits and unlinks
            # are historical decisions, never support for the reinstated fact.
            ceiling = row["revision"]
            decisions = []
            history = await graph.db.scalars(select(model.receipt).where(
                model.project_id == graph.project_id, key == str(subject_id),
                model.revision.between(row["evidence_start"], ceiling),
            ).order_by(model.revision.desc()))
            for entry in history:
                if entry["revision"] > ceiling:
                    continue
                if entry.get("restored_from"):
                    ceiling = entry["restored_from"]
                elif not entry.get("migrated"):
                    decisions.append(entry["request_id"])
            decisions.reverse()
        facts = [StoryFact(id=str(uuid5(UUID(decisions[0]), field)), field=field,
                           value=str(row[field]), decision_id=decisions[0])
                 for field in ("semantic", "term", "kinship_type", "scope", "position", "start_year", "end_year", "condition",
                               "share", "name", "source_role", "target_role", "role")
                 if row.get(field) is not None]
    result = [EvidenceFact(**fact.model_dump(), scope=row.get("scope", "项目设定"), groups=[
        EvidenceGroup(stance="support", sources=[DecisionRef(kind=kind, request_id=key)
                                                   for key in [fact.decision_id, *fact.sources]])
    ]) for fact in facts]
    # 章内新建时同一决定产生多个值。每个值的原句和撤回独立，不能把创建决定再算一次。
    chapter_facts = {item.id for item in result if item.origin == "chapter"}
    if chapter_facts:
        linked = set(await graph.db.scalars(select(StoryChapterSource.request_id).where(
            StoryChapterSource.project_id == graph.project_id, StoryChapterSource.request_id.in_(chapter_facts))))
        for item in result:
            if item.id in linked:
                item.groups[0].sources = [DecisionRef(kind="chapter", request_id=item.id)]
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
        if len(rows) != len(ids) or any(row.get("removed") or not row.get("confirmed_setting", True) for row in rows):
            raise HTTPException(404, "无法查证本项目的原始决定，请核对出处")
        result.extend(rows)
    return result


async def report(graph: ProjectStoryGraphReader, kind: Subject, subject_id: UUID) -> EvidenceReport:
    """Issue a typed query through either authorized reader."""
    return await graph.evidence(EvidenceQuery(kind=kind, subject_id=subject_id))


async def read_evidence(graph: _ProjectReader, kind: Subject, subject_id: UUID) -> EvidenceReport:
    """Resolve all references without counting a shared source twice."""
    await graph.project()
    items = await _facts(graph, kind, subject_id)
    by_id = {item.id: item for item in items}
    rows = await graph.db.scalars(select(StoryEvidence).where(
        StoryEvidence.project_id == graph.project_id, StoryEvidence.kind == kind,
        StoryEvidence.fact_id.in_(by_id.keys()),
    ).order_by(StoryEvidence.request_id))
    for row in rows:
        fact = by_id[row.fact_id]
        group = EvidenceGroup.model_validate(row.receipt)
        # 共同采用时，首份决定只是合读组的一个成员，不能再单独支撑该事实。
        if any(ref.kind == "chapter" for ref in group.sources) and group.sources[0] in fact.groups[0].sources:
            fact.groups[0].sources.extend(group.sources[1:])
        else:
            fact.groups.append(group)
    changes = await graph.db.scalars(select(StorySourceChange.receipt).where(
        StorySourceChange.project_id == graph.project_id, StorySourceChange.fact_id.in_(by_id),
    ).order_by(StorySourceChange.sequence))
    for entry in changes:
        change = SourceReceipt.model_validate(entry)
        fact = by_id[str(change.fact_id)]
        fact.changes.append(change)
        apply_source(fact, change)
    for fact in items:
        assess_groups(fact)
    refs = {source for item in items for group in item.groups for source in group.sources}
    history, distinctions = [], {}
    criteria = StoryReview.subject_id == str(subject_id)
    if kind == "identity":
        criteria = or_(criteria, StoryReview.fact_id.in_(by_id), StoryReview.receipt["peer_id"].as_string() == str(subject_id))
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
    # 章源决定只能通过原始章节核对，直接复用其回执会绕过章内授权和出处撤回。
    ids = [str(ref.request_id) for ref in change.sources]
    if ids and await graph.db.scalar(select(StoryChapterSource.request_id).where(
            StoryChapterSource.project_id == graph.project_id, StoryChapterSource.request_id.in_(ids))):
        raise HTTPException(409, "请从章节建议核对原始出处")
    await _decisions(graph, change.sources)
    graph.db.add(StoryEvidence(project_id=graph.project_id, request_id=str(change.request_id),
                               subject_id=str(subject_id), kind=kind, fact_id=str(change.fact_id), receipt=payload))
    fact.groups.append(EvidenceGroup(stance=change.stance, sources=change.sources))
    assess_groups(fact)
    await index_pending(graph, kind, subject_id, fact)
    await graph.db.flush()
    return change


def active_exclusion(fact: EvidenceFact) -> ReviewReceipt | None:
    """明确区分及撤销区分不改变本条事实的排除决定。"""
    last = next((item for item in reversed(fact.reviews)
                 if not item.peer_id and item.action in ("exclude", "revoke", "revise")), None)
    return last if last and last.action == "exclude" else None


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
    if active_exclusion(fact) and change.action in ("phase", "independent"):
        raise HTTPException(409, "已明确排除，请先修订或撤销排除决定")
    # 反证期间改判或另定分期，撤回反证时也不能把旧范围当成新决定。
    chapter_conflict = any(group.stance == "against" and any(ref.kind == "chapter" for ref in group.sources)
                           and not set(fact.withdrawn).intersection(group.sources) for group in fact.groups)
    blocked = fact.blocked
    if change.action in ("conflict", "exclude") or (
            chapter_conflict and change.action in ("revise", "phase", "independent", "defer")):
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


def apply_source(fact, change):
    """A group survives only if all its required sources remain available."""
    if change.withdrawn:
        fact.withdrawn.append(change.source)
    else:
        fact.withdrawn.remove(change.source)


def assess_groups(fact):
    """Require independent support and no complete opposing group."""
    withdrawn = set(fact.withdrawn)
    complete = {group.stance for group in fact.groups if not withdrawn.intersection(group.sources)}
    fact.pending = complete != {"support"}
    fact.validity = "pending" if fact.pending else "valid"


async def change_source(graph, kind, subject_id, change: SourceWrite, *, chapter_save=False) -> SourceReceipt:
    """Keep replay immutable and never transfer a restoration to another assertion."""
    await graph.project(lock=True)
    previous = await graph.db.get(StorySourceChange, (graph.project_id, str(change.request_id)))
    if previous:
        saved = SourceReceipt.model_validate(previous.receipt)
        if (saved.kind != kind or saved.subject_id != subject_id
                or saved.model_dump(include=set(SourceWrite.model_fields)) != change.model_dump()):
            raise HTTPException(409, "请求标识已用于其他出处操作")
        return saved
    current = await report(graph, kind, subject_id)
    fact = next((item for item in current.items if item.id == str(change.fact_id)), None)
    if not fact or len(fact.changes) != change.expected_count:
        raise HTTPException(409, "事实或出处已变化，请重新查证")
    if not any(change.source in group.sources for group in fact.groups):
        raise HTTPException(422, "本项事实未引用该出处")
    if not chapter_save and change.source.kind == 'chapter' and any(
            group.stance == 'against' and change.source in group.sources for group in fact.groups):
        raise HTTPException(409, '请先核实原章的反证，不能单独撤回')
    if (change.source in fact.withdrawn) == change.withdrawn:
        raise HTTPException(409, "出处状态已变化，请重新查证")
    if not change.withdrawn:
        source = await graph.db.get(StoryChapterSource, (graph.project_id, str(change.source.request_id)))
        if source and source.history_id != await graph.db.scalar(select(ChapterHistory.id).where(
                ChapterHistory.chapter_id == source.chapter_id).order_by(ChapterHistory.id.desc()).limit(1)):
            raise HTTPException(409, "原章依据已变化，请从当前章稿重新核实")
    apply_source(fact, change)
    assess_groups(fact)
    receipt = SourceReceipt(**change.model_dump(), kind=kind, subject_id=subject_id,
                            pending=fact.pending, blocked=fact.blocked)
    graph.db.add(StorySourceChange(project_id=graph.project_id, fact_id=fact.id, sequence=len(fact.changes) + 1,
                                   request_id=str(change.request_id), receipt=receipt.model_dump(mode="json")))
    await index_pending(graph, kind, subject_id, fact)
    await graph.db.flush()
    return receipt


async def index_pending(graph, kind, subject_id, fact):
    """Project source availability independently of human review decisions."""
    prior = await graph.db.get(StoryPending, (graph.project_id, fact.id))
    if fact.pending and not prior:
        graph.db.add(StoryPending(project_id=graph.project_id, fact_id=fact.id, kind=kind,
                                  subject_id=str(subject_id), field=fact.field))
    elif prior and not fact.pending:
        await graph.db.delete(prior)

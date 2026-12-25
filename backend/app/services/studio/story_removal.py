"""Retire identities without deleting decisions, evidence or historical references."""
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import or_, select
from sqlalchemy.orm import aliased

from app.models import StoryDecision, StoryRelationDecision as Edge
from app.schemas.studio.story_removal import RemovalPreview, RemovalReceipt
from app.services.studio import story_chapter_links
from app.services.studio.story_change_log import fingerprint, record, replay
from app.services.studio.story_evidence import report


async def preview(graph, target):
    """Count suspended and historical-period links too, even with an unreadable peer."""
    await graph.project(lock=True)
    key = str(target.identity_id)
    current = await graph.db.scalar(graph.current_receipts().where(StoryDecision.identity_id == key))
    if not current:
        raise HTTPException(404, "找不到本项目的有效身份")
    newer = aliased(Edge)
    links = list(await graph.db.scalars(select(Edge.receipt).where(
        Edge.project_id == graph.project_id,
        or_(Edge.source_id == key, Edge.target_id == key),
        Edge.receipt["confirmed_setting"].as_boolean().is_(True),
        ~select(newer.revision).where(newer.project_id == graph.project_id, newer.relation_id == Edge.relation_id,
                                      newer.revision > Edge.revision).exists(),
    ).order_by(Edge.relation_id)))
    peers = {endpoint for row in links for endpoint in (row["source_id"], row["target_id"])}
    names = await graph.db.scalars(graph.current_receipts().where(StoryDecision.identity_id.in_(peers)))
    endpoints = {item["id"]: item["attributes"]["display_name"] for item in names}
    if endpoints.keys() != peers:
        raise HTTPException(409, "无法核对全部关系端点，不能移除")
    previous = list(await graph.db.scalars(graph.current_receipts(include_merged=True).where(
        StoryDecision.receipt["merged_into"].as_string() == key)))
    plan = RemovalPreview(identity=current, evidence=await report(graph, "identity", target.identity_id),
                          relations=links, endpoints=endpoints, previous=previous, blockers=[])
    plan.chapters = await story_chapter_links.links(graph, {key})
    if plan.chapters:
        plan.blockers.append("请先解除或改派章节关联")
    if plan.identity.roles:
        plan.blockers.append("请先改派故事角色")
    if links:
        plan.blockers.append("请先核对并处理关系，已结束的历史关系仍引用该身份")
    if previous:
        plan.blockers.append("仍有合并记录指向该身份，请先核对合并去向")
    plan.basis = fingerprint(plan.model_dump(mode="json"))
    return plan


async def commit(graph, command):
    """Revalidate references under the project lock before appending a terminal revision."""
    prior = await replay(graph, "remove_identity", command)
    if prior:
        return RemovalReceipt.model_validate(prior)
    plan = await preview(graph, command)
    if command.basis != plan.basis:
        raise HTTPException(409, "身份、依据或引用已变化，请重新预览")
    if plan.blockers:
        raise HTTPException(409, "、".join(plan.blockers))
    result = plan.identity.model_copy(update={
        "removed": True, "revision": plan.identity.revision + 1, "request_id": str(uuid4()),
    })
    graph.db.add(StoryDecision(project_id=graph.project_id, request_id=result.request_id,
                               identity_id=result.id, revision=result.revision, receipt=result.model_dump()))
    receipt = RemovalReceipt(request_id=command.request_id, result=result)
    await record(graph, "remove_identity", command, receipt, None)
    return receipt


async def unlink(graph, command):
    """在项目锁内重查预览，仅解除章节对应，同步撤回相关支持。"""
    from app.models.studio_projects import Chapter, ChapterHistory
    from app.schemas.studio.story_undo import UndoEntry
    from app.services.chapters.history import archive, content
    from app.services.studio.story_link_undo import latest_move
    from app.services.task_service import TaskService

    prior = await replay(graph, "links", command)
    if prior:
        return UndoEntry.model_validate(prior)
    plan = await preview(graph, command)
    if command.basis != plan.basis or not plan.chapters:
        raise HTTPException(409, "章节关联已变化，请重新核对")
    moved = []
    for link in plan.chapters:
        history = await graph.db.get(ChapterHistory, link.history_id)
        chapter = await graph.db.get(Chapter, history.chapter_id, with_for_update=True)
        if chapter.understanding_unsaved:
            raise HTTPException(409, "请先核对尚未保存的分析")
        previous = content(chapter)
        matches = [m for m in chapter.understanding["project_matches"] if m["project_identity_id"] != plan.identity.id]
        chapter.understanding = dict(chapter.understanding, project_matches=matches)
        await archive(graph.db, chapter, previous, decision=True)
        moved.append(await latest_move(graph.db, chapter))
        await TaskService(graph.db).invalidate_source(chapter)
    receipt = UndoEntry(change_id=command.request_id, title=f"解除章节关联 · {len(moved)} 章")
    await record(graph, "links", command, receipt, dict(moved=moved))
    return receipt

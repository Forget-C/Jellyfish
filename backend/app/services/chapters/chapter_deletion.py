"""删除正式章稿前按事实核对失去的章源，预览不写入任何变更。"""
from uuid import UUID, uuid4

from fastapi import HTTPException
from sqlalchemy import func, select

from app.core.story_relations import relations
from app.models.story_evidence import StoryChapterSource, StoryEvidence
from app.models.story_relations import StoryRelationDecision
from app.models.studio_projects import ChapterHistory
from app.models.task import Task
from app.services.studio.task_retirement import chapter_task_condition
from app.schemas.studio.chapter_sources import DeletionImpact, DeletionPreview, PlanTaskLoss
from app.schemas.studio.story_evidence import DecisionRef, EvidenceGroup, SourceWrite
from app.schemas.studio.story_identities import StoryDetails
from app.services.chapters import plan_deletion
from app.services.chapters.confirmation_review import digest
from app.services.chapters.story_citations import _target, relocation
from app.services.studio.project_access import allows_story
from app.services.studio.story_evidence import assess_groups, change_source, report
from app.services.studio.story_identities import ProjectStoryGraph


async def _subjects(db, chapter, sources):
    subjects = {}
    for source in sources:
        key_id = (chapter.project_id, source.request_id)
        entry = await db.get(StoryEvidence, key_id)
        if entry and entry.kind == 'relation':
            subjects.setdefault(('relation', UUID(entry.subject_id)), set()).add(source.request_id)
            continue
        relation = await db.get(StoryRelationDecision, key_id)
        if relation:
            key = ('relation', UUID(relation.relation_id))
        else:
            prior = await db.get(ChapterHistory, source.history_id)
            if not prior or prior.chapter_id != chapter.id or not (target := _target(prior.content, source.owner)):
                raise HTTPException(409, '无法核实原出处，未删除章节')
            key = ('identity', UUID(target))
        subjects.setdefault(key, set()).add(source.request_id)
    return subjects


async def _plan(db, chapter, *, lock=False, draft=None):
    """只按同一事实的有效组判断，撤回限定不能扩大关系适用范围。"""
    statement = select(StoryChapterSource).where(
        StoryChapterSource.project_id == chapter.project_id, StoryChapterSource.chapter_id == chapter.id
    ).order_by(StoryChapterSource.request_id)
    sources = (await db.scalars(statement.with_for_update() if lock else statement)).all()
    graph = ProjectStoryGraph(db, chapter.project_id)
    if sources:
        await graph.project(lock=lock)
        if not await allows_story(db, chapter.project_id, 'read'):
            raise HTTPException(409, '无法核实项目出处，未更改章节')
    version = await db.scalar(select(ChapterHistory.id).where(
        ChapterHistory.chapter_id == chapter.id).order_by(ChapterHistory.id.desc()).limit(1))
    basis = [chapter.project_id, chapter.id, chapter.draft_instance_id, version]
    if draft is not None:
        # 出处预览只接收故事层内容，联合保存时下游剧本与生成建议不改变出处。
        basis.append({key: value for key, value in draft.items()
                      if key not in ('structured_script', 'script_guidance')})
        facts = {}
        lost = []
        for source in sources:
            entry = await db.get(StoryEvidence, (chapter.project_id, source.request_id))
            if entry and entry.receipt.get('stance') == 'against':
                continue
            _, _, start, _ = await relocation(graph, chapter.id, draft, source, facts)
            if start is None:
                lost.append(source)
        sources = lost
    affected = []
    items = []
    for (kind, subject), ids in (await _subjects(db, chapter, sources)).items():
        current = await report(graph, kind, subject)
        if kind == 'identity':
            person, = (await graph.details(StoryDetails(ids=(subject,)))).items
            name = person.attributes['display_name']
        else:
            edge = next(row for row in current.decisions if str(row.id) == str(subject))
            first, second = (await graph.details(StoryDetails(ids=(edge.source_id, edge.target_id)))).items
            name = ' · '.join([first.attributes['display_name'], relations()[edge.semantic].forward,
                              second.attributes['display_name']])
        for fact in current.items:
            refs = [ref for group in fact.groups for ref in group.sources
                    if str(ref.request_id) in ids and ref not in fact.withdrawn]
            if not refs:
                continue
            if draft is not None and not any(
                    group.stance == 'support' and not set(group.sources).intersection(fact.withdrawn)
                    for group in fact.groups):
                continue
            original = fact.model_dump(mode='json')
            fact.withdrawn.extend(refs)
            assess_groups(fact)
            if draft is not None and any(
                    group.stance == 'support' and not set(group.sources).intersection(fact.withdrawn)
                    for group in fact.groups):
                continue
            basis.append([kind, str(subject), original])
            affected.append((kind, subject, fact, refs))
            effect = '失去最后支持' if fact.pending else '仍有独立支持'
            if all(group.stance == 'against' for group in fact.groups if any(r in refs for r in group.sources)):
                effect = '撤回反证'
            elif kind == 'relation' and fact.field != 'semantic' and fact.pending:
                effect = '失去限定'
            value = relations()[fact.value].forward if fact.field == 'semantic' else fact.value or ''
            items.append(DeletionImpact(id=fact.id, subject=name, field=fact.field, value=value,
                                        scope=fact.scope, effect=effect))
    result = DeletionPreview(token='', items=items)
    if draft is None:
        result.plans = await plan_deletion.losses(db, chapter, lock=lock)
        result.history_count = await db.scalar(select(func.count(ChapterHistory.id)).where(
            ChapterHistory.chapter_id == chapter.id))
        result.script_scenes = len((chapter.structured_script or {}).get('scenes', []))
        known = {job.id for plan in result.plans for job in plan.tasks}
        jobs = select(Task.id, Task.title, Task.status).where(
            chapter_task_condition(chapter), Task.target_removed.is_(False)).order_by(Task.id)
        result.chapter_tasks = [PlanTaskLoss(id=row.id, title=row.title, status=row.status)
                                for row in await db.execute(jobs.with_for_update() if lock else jobs)
                                if row.id not in known]
        history = await plan_deletion.chapter_canvases(db, chapter, result, lock)
        basis.extend([result.model_dump(mode='json'), history])
    result.token = digest(basis)
    return result, affected, sources


async def preview(db, chapter):
    """只返回受影响的单项，不把章稿原句写入预览。"""
    plan, _, _ = await _plan(db, chapter)
    return plan


async def withdraw(db, chapter, choice):
    """与章稿删除共用事务。先登记选定的独立组，再逐项撤回原组中的本章出处。"""
    plan, affected, sources = await _plan(db, chapter, lock=True)
    plan_deletion.require_idle(plan.plans)
    if choice and any(job.status in ('queued', 'running') for job in plan.chapter_tasks):
        raise HTTPException(409, '请先结束在途任务，再重新预览')
    if not choice and (affected or plan.plans or plan.canvases):
        raise HTTPException(409, '请先预览删章影响')
    await _settings(db, chapter, plan, affected, choice)
    graph = ProjectStoryGraph(db, chapter.project_id)
    for kind, subject, fact, refs in affected:
        for count, ref in enumerate(refs, len(fact.changes)):
            await change_source(graph, kind, subject, SourceWrite(
                request_id=uuid4(), source=ref, fact_id=fact.id, withdrawn=True, expected_count=count),
                chapter_save=True)
    # 保留原决定与失效标识，不让同号新章重用旧定位。空编号不是合法章节编号。
    for source in sources:
        source.chapter_id = source.owner = ''
        source.start = source.end = 0
    await db.flush()


async def save_sources(db, chapter, draft, *, confirm=False, choice=None):
    """改稿只列失去最后支持的事实，明确选择与正式变更共用事务。"""
    plan, affected, _ = await _plan(db, chapter, lock=confirm, draft=draft)
    if confirm:
        if affected and not choice:
            raise HTTPException(409, '请先预览改稿影响')
        await _settings(db, chapter, plan, affected, choice)
    return plan


async def _settings(db, chapter, plan, affected, choice):
    settings = set(choice.settings) if choice else set()
    if choice and (plan.token != choice.token or len(settings) != len(choice.settings)
                   or not settings.issubset(item.id for item in plan.items if item.effect != '撤回反证')):
        raise HTTPException(409, '章稿或项目依据已变化，请重新预览影响')
    if affected and not await allows_story(db, chapter.project_id, 'update'):
        raise HTTPException(403, '无权维护项目出处')
    for kind, subject, fact, _ in affected:
        if fact.id in settings:
            key = uuid4()
            group = EvidenceGroup(stance='support', sources=[DecisionRef(kind='setting', request_id=key)])
            db.add(StoryEvidence(project_id=chapter.project_id, subject_id=str(subject), kind=kind,
                                 request_id=str(key), fact_id=fact.id, receipt=group.model_dump(mode='json')))
            await db.flush()

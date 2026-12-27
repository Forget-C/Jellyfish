"""批量解析任务来源；只提供轻量导航信息，不复制业务详情或任务状态。"""

from sqlalchemy import func, select

from app.models.experiment_sessions import ExperimentSession
from app.models.directing import Sequence, DirectingRevision, StoryboardDraft
from app.models.task import Task
from app.models.studio_projects import ShootingPlan
from app.models.studio import Actor, Character, Scene, Prop, Costume, Chapter, Project
from app.schemas.task import TaskSourceRead

_ASSETS = {"actor": Actor, "character": Character, "scene": Scene, "prop": Prop, "costume": Costume}
_SCRIPT_TARGETS = {
    "consistency_check", "script_optimization", "script_simplification",
    "character_portrait_analysis", "prop_info_analysis", "scene_info_analysis", "costume_info_analysis",
    "script_processing",
}


def _canvas_sources(target, ids, *columns):
    from app.models.generation_canvas import GenerationCanvas
    from app.services.chapters.canvases import delivered_chapter_canvases

    delivered = delivered_chapter_canvases().subquery()
    chapter_id = func.coalesce(delivered.c.chapter_id, Sequence.chapter_id).label('chapter_id')
    return (select(*columns, chapter_id).select_from(target)
            .join(GenerationCanvas, GenerationCanvas.id == target.canvas_id)
            .outerjoin(delivered, delivered.c.id == GenerationCanvas.id)
            .outerjoin(Sequence, Sequence.id == GenerationCanvas.sequence_id)
            .where(target.id.in_(ids)))


async def resolve_task_sources(db, rows) -> dict[str, TaskSourceRead]:
    """按来源类型批量核实；来源失效不猜测替代编辑对象。"""
    grouped: dict[str, dict[str, str]] = {}
    for row in rows:
        kind, identity = row.target_type, row.target_id
        if kind == "actor_portrait":
            kind = "actor"
        elif kind and kind.endswith("_image_slot"):
            kind, identity = kind.removesuffix("_image_slot"), row.target_parent_id
            if kind == "character_look":
                kind = "character"
        elif kind in _SCRIPT_TARGETS:
            if identity and ":" in identity:
                prefix, identity = identity.split(":", 1)
                kind = prefix.removesuffix("_image")
            else:
                kind = "script"
        if identity:
            grouped.setdefault(kind, {})[row.id] = identity
    result = {}
    for kind, identities in grouped.items():
        ids = set(identities.values())
        found = {}
        if kind == "chapter_draft_analysis":
            # target_id 是判重摘要，只有受理时核实的定位信息能用于任务返回。
            metadata = Task.input_snapshot["task_public_metadata"]
            query = select(Task.id, Task.project_id, metadata.label("source")).join(
                Project, Project.id == Task.project_id).where(Task.id.in_(identities))
            for row in await db.execute(query):
                if not row.source or row.source.get("project_id") != row.project_id:
                    continue
                chapter = row.source.get("chapter_id")
                draft = row.source.get("draft_id")
                if chapter:
                    result[row.id] = TaskSourceRead(kind="chapter", id=chapter, chapter_id=chapter,
                        title="章节原文", project_id=row.project_id)
                elif draft:
                    result[row.id] = TaskSourceRead(kind="chapter_draft", id=draft,
                        title=f"新建稿 · {draft[-6:]}", project_id=row.project_id)
            continue
        if kind in {"chapter_idea", "text_consistency_check", "text_optimization", "text_simplification"}:
            query = select(Task.id, Task.project_id, Task.target_id).join(
                Project, Project.id == Task.project_id).where(Task.id.in_(identities.keys()))
            for row in await db.execute(query):
                result[row.id] = TaskSourceRead(kind="chapter_draft", id=row.target_id,
                    title=f"新建稿 · {row.target_id[-6:]}", project_id=row.project_id)
            continue
        if kind == "shooting_direction":
            from app.services.studio.project_access import allows_chapter

            allowed = {}
            meta = Task.input_snapshot["task_public_metadata"]
            query = select(Task.id.label("task_id"), ShootingPlan.id.label("plan_id"), ShootingPlan.name,
                           Chapter.id, Chapter.project_id).select_from(Task).join(
                ShootingPlan, (ShootingPlan.id == Task.target_id)
                & (ShootingPlan.chapter_id == meta["chapter_id"].as_string())).join(
                Chapter, Chapter.id == ShootingPlan.chapter_id).where(
                    Task.id.in_(identities), Chapter.project_id == Task.project_id,
                    Task.target_removed.is_(False), Task.target_id == meta["plan_id"].as_string())
            for row in await db.execute(query):
                if row.id not in allowed:
                    allowed[row.id] = await allows_chapter(db, row, "read")
                if allowed[row.id]:
                    result[row.task_id] = TaskSourceRead(kind=kind, id=row.plan_id, title=row.name,
                        project_id=row.project_id, chapter_id=row.id)
            continue
        if kind in ('storyboard_draft', 'storyboard_division', 'storyboard_objects'):
            metadata = Task.input_snapshot['task_public_metadata']
            generating = kind == 'storyboard_draft'
            draft_id = Task.target_id if generating else metadata['draft_id'].as_string()
            scene_id = Task.input_snapshot['scene_id'].as_string() if generating else metadata['scene_id'].as_string()
            query = select(Task.id, StoryboardDraft.id.label('draft_id'), StoryboardDraft.name, StoryboardDraft.task_ids, Chapter.id.label('chapter_id'),
                           Chapter.project_id, scene_id.label('scene_id'),
                           Task.storyboard_interaction['pending']['id'].as_string().label('question_id')).select_from(Task).join(
                StoryboardDraft, StoryboardDraft.id == draft_id).join(Chapter, Chapter.id == StoryboardDraft.chapter_id).where(
                    Task.id.in_(identities.keys()), Chapter.project_id == Task.project_id)
            if generating:
                query = query.where(Task.input_snapshot['chapter_id'].as_string() == Chapter.id)
            for row in await db.execute(query):
                current = not generating or (row.task_ids or {}).get(row.scene_id) == row.id
                result[row.id] = TaskSourceRead(kind=kind if current else 'storyboard_stale', id=row.draft_id, title=row.name, project_id=row.project_id,
                    chapter_id=row.chapter_id, scene_id=row.scene_id, question_id=row.question_id)
            continue
        if kind in _ASSETS:
            model = _ASSETS[kind]
            columns = [model.id, model.name, model.project_id]
            for row in (await db.execute(select(*columns).where(model.id.in_(ids)))).all():
                found[row.id] = TaskSourceRead(kind=kind, id=row.id, title=row.name,
                                               project_id=row.project_id)
        elif kind == "library_appearance_candidate":
            for tenant in ids:
                found[tenant] = TaskSourceRead(kind=kind, id=tenant, title="资产库")
        elif kind == "appearance_candidate":
            for row in (await db.execute(select(Project.id, Project.name).where(Project.id.in_(ids)))).all():
                found[row.id] = TaskSourceRead(kind=kind, id=row.id, title=row.name, project_id=row.id)
        elif kind in {"directing_sequence", "directing_unit", "directing_image"}:
            query = select(Sequence.id, Sequence.title, Sequence.chapter_id, Chapter.project_id).join(Chapter, Chapter.id == Sequence.chapter_id)
            if kind in {"directing_unit", "directing_image"}:
                query = query.add_columns(DirectingRevision.id.label("lookup_id")).join(DirectingRevision, DirectingRevision.sequence_id == Sequence.id).where(DirectingRevision.id.in_(ids))
            else:
                query = query.add_columns(Sequence.id.label("lookup_id")).where(Sequence.id.in_(ids))
            for row in (await db.execute(query)).all():
                found[row.lookup_id] = TaskSourceRead(kind="sequence", id=row.id, title=row.title,
                                                     chapter_id=row.chapter_id, project_id=row.project_id)
        elif kind in {"directing_chapter", "chapter_analysis"}:
            for row in (await db.execute(select(Chapter.id, Chapter.title, Chapter.project_id).where(Chapter.id.in_(ids)))).all():
                found[row.id] = TaskSourceRead(kind="chapter", id=row.id, title=row.title, chapter_id=row.id, project_id=row.project_id)
        elif kind == "canvas_node":
            from app.models.generation_canvas import CanvasRunNode, GenerationCanvas
            query = _canvas_sources(CanvasRunNode, ids, CanvasRunNode, GenerationCanvas)
            for node, canvas, chapter_id in (await db.execute(query)).all():
                found[node.id] = TaskSourceRead(kind="generation_canvas", id=canvas.id, title=canvas.document["name"],
                    project_id=canvas.project_id, canvas_id=canvas.id, run_id=node.run_id, node_id=node.id,
                    chapter_id=chapter_id,
                    sequence_id=canvas.sequence_id)
        elif kind == 'canvas_check_report':
            from app.models.generation_canvas import CanvasCheckReport, GenerationCanvas
            query = _canvas_sources(
                CanvasCheckReport, ids, CanvasCheckReport.id, CanvasCheckReport.check_card_id, GenerationCanvas.id.label('canvas_id'),
                GenerationCanvas.project_id, GenerationCanvas.sequence_id, GenerationCanvas.document['name'].as_string().label('title'))
            for row in (await db.execute(query)).all():
                found[row.id] = TaskSourceRead(kind='generation_canvas', id=row.canvas_id, title=row.title,
                    project_id=row.project_id, canvas_id=row.canvas_id, check_card_id=row.check_card_id, check_report_id=row.id,
                    chapter_id=row.chapter_id, sequence_id=row.sequence_id)
            for task in rows:
                source = found.get(identities.get(task.id))
                if source and source.project_id == task.project_id:
                    result[task.id] = source
            continue
        elif kind == "experiment_session":
            for row in (await db.execute(select(ExperimentSession.id, ExperimentSession.title).where(ExperimentSession.id.in_(ids)))).all():
                found[row.id] = TaskSourceRead(kind=kind, id=row.id, title=row.title)
        elif kind == "script":
            for row in (await db.execute(select(Chapter.id, Chapter.title, Chapter.project_id).where(Chapter.id.in_(ids)))).all():
                found[row.id] = TaskSourceRead(kind="chapter", id=row.id, title=row.title, chapter_id=row.id, project_id=row.project_id)
            remaining = ids - found.keys()
            if remaining:
                for row in (await db.execute(select(Project.id, Project.name).where(Project.id.in_(remaining)))).all():
                    found[row.id] = TaskSourceRead(kind="project", id=row.id, title=row.name, project_id=row.id)
        result.update({task_id: found[identity] for task_id, identity in identities.items() if identity in found})
    for task in rows:
        if task.target_type in ('canvas_node', 'canvas_check_report') and task.id not in result:
            result[task.id] = TaskSourceRead(kind='deleted_canvas', id=task.target_id or task.id, title='画布已删除')
    return result

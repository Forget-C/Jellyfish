"""按获准的真实位置查找文件，画布的章节归属取自固定来源。"""

from pydantic import ValidationError
from sqlalchemy import and_, or_, select

from app.models.generation_canvas import GenerationCanvas
from app.models.studio import Chapter, FileUsage, Project
from app.schemas.generation_canvas import CanvasDocument
from app.schemas.studio.files import FilePosition, FilePositions
from app.services.generation_canvas.file_usage import current_file_usage
from app.services.generation_canvas.files import canvas_file_origins
from app.services.generation_canvas.store import free_canvas_scope
from app.services.studio.project_access import allows_chapter, readable_projects


async def _chapters(db, projects, chapter_id=None, title=None):
    stmt = select(Chapter).where(Chapter.project_id.in_(projects))
    if chapter_id is not None:
        stmt = stmt.where(Chapter.id == chapter_id)
    if title:
        stmt = stmt.where(Chapter.title == title)
    return {c.id: c for c in await db.scalars(stmt.order_by(Chapter.index, Chapter.id))
            if (chapter_id is None or c.id == chapter_id) and await allows_chapter(db, c, "read")}


async def _canvases(db, projects, chapters, *, include_free, canvas_id=None):
    scope = and_(GenerationCanvas.kind == "scene", GenerationCanvas.project_id.in_(projects))
    if include_free:
        scope = or_(scope, and_(GenerationCanvas.kind == "free", GenerationCanvas.project_id.is_(None),
                                *free_canvas_scope(db)))
    stmt = select(GenerationCanvas).where(scope)
    if canvas_id is not None:
        stmt = stmt.where(GenerationCanvas.id == canvas_id)
    for canvas in await db.scalars(stmt.order_by(GenerationCanvas.id)):
        if canvas_id is not None and canvas.id != canvas_id:
            continue
        source = canvas.document.get("fixed_source") or {}
        chapter_id = source.get("chapter_id")
        if chapter_id is not None:
            chapter = chapters.get(chapter_id)
            if not chapter or chapter.project_id != canvas.project_id:
                continue
        yield canvas, chapter_id


async def position_file_ids(db, project_id, chapter_id, chapter_title, canvas_id, shortcut=None):
    """先核对同一画布和所属章节，再合并当前卡片、画布成果与直接章节登记。"""
    title = (chapter_title or "").strip()
    by_chapter = chapter_id is not None or bool(title)
    if not by_chapter and canvas_id is None and not shortcut:
        return None
    projects = [project_id] if project_id is not None else await readable_projects(db)
    chapters = await _chapters(db, projects, chapter_id, title)
    ids = set()
    if canvas_id is None and not shortcut:
        ids.update(await db.scalars(select(FileUsage.file_id).join(
            Chapter, and_(Chapter.id == FileUsage.chapter_id, Chapter.project_id == FileUsage.project_id),
        ).where(Chapter.id.in_(chapters.keys()))))
    async for canvas, source in _canvases(
        db, projects, chapters, include_free=project_id is None and not by_chapter, canvas_id=canvas_id,
    ):
        if by_chapter and source is None:
            continue
        if shortcut:
            # 只有可读取的完整保存文档和同一画布的历史来源才能证明卡片已删。
            try:
                current = {card.id for card in CanvasDocument.model_validate(canvas.document).cards}
            except ValidationError:
                continue
            for key, cards in (await canvas_file_origins(db, canvas)).items():
                if cards and (shortcut == "unselected" or (cards - current).intersection(canvas.card_types)):
                    ids.add(key)
            continue
        ids.update(await current_file_usage(db, canvas, None))
        if cover := canvas.document.get("cover_file_id"):
            ids.add(cover)
        ids.update(key for key, cards in (await canvas_file_origins(db, canvas)).items() if cards)
    return ids


async def file_positions(db, project_id):
    """只返回当前可查的真实目标，项目内排除个人自由画布。"""
    projects = [project_id] if project_id is not None else await readable_projects(db)
    chapters = await _chapters(db, projects)
    names = select(Project.id, Project.name).where(Project.id.in_(projects)).order_by(Project.name, Project.id)
    return FilePositions(
        projects=[FilePosition(id=pid, name=name) for pid, name in await db.execute(names)],
        chapters=[FilePosition(id=c.id, name=c.title, project_id=c.project_id, index=c.index)
                  for c in chapters.values()],
        canvases=[FilePosition(id=c.id, name=c.document["name"], project_id=c.project_id, chapter_id=source)
                  async for c, source in _canvases(db, projects, chapters, include_free=project_id is None)],
    )

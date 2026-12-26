"""以保存的整章正文创建独立画布。"""
from hashlib import sha256
from uuid import NAMESPACE_URL, UUID, uuid4, uuid5

from fastapi import HTTPException
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.directing import StoryboardDraft
from app.models.studio import Chapter
from app.models.studio_projects import ShootingPlan
from app.services.chapters.explanations import explanation_basis, storyboard_explanations
from app.services.chapters.storyboards import adopted_understanding
from app.models.generation_canvas import CanvasSaveReceipt, GenerationCanvas
from app.schemas.generation_canvas import ChapterCanvasBasis, CanvasFixedSource, CanvasRead, ChapterCanvasSummary, CreativeBasisCard
from app.services.generation_canvas.store import CanvasStore, SceneCanvasSeed


DELIVERY_RECEIPT = 'chapter-create'
PAGE_SIZE = 10


def delivered_chapter_canvases():
    """两种创建方式都在首次交付时写入唯一回执，预建目标不占用页码。"""
    return (select(Chapter.id.label('chapter_id'), GenerationCanvas.id, GenerationCanvas.updated_at)
            .select_from(Chapter)
            .join(GenerationCanvas, GenerationCanvas.project_id == Chapter.project_id)
            .join(CanvasSaveReceipt, CanvasSaveReceipt.canvas_id == GenerationCanvas.id)
            .where(GenerationCanvas.kind == 'scene', CanvasSaveReceipt.request_id == DELIVERY_RECEIPT,
                   GenerationCanvas.document['fixed_source']['chapter_id'].as_string() == Chapter.id))


async def delete_delivered_canvases(db: AsyncSession, chapter: Chapter) -> None:
    """章节已持锁。按交付回执锁定本章画布，沿用画布占用保护和文件释放规则。"""
    statement = delivered_chapter_canvases().where(
        Chapter.id == chapter.id, Chapter.project_id == chapter.project_id,
    ).order_by(GenerationCanvas.id).with_for_update()
    store = CanvasStore(db, chapter.project_id)
    for row in await db.execute(statement):
        canvas = await store.get(row.id, lock=True)
        await store.delete_record(canvas, expected_revision=canvas.revision)


async def delivered_store(db: AsyncSession, project_id: str, chapter_id: str, canvas_id: str) -> CanvasStore:
    """只有当前章节已交付的画布才允许从列表管理。"""
    if not await db.scalar(delivered_chapter_canvases().where(
            Chapter.id == chapter_id, Chapter.project_id == project_id, GenerationCanvas.id == canvas_id)):
        raise HTTPException(404, '未找到该章节画布')
    return CanvasStore(db, project_id)


async def has_shooting_plan(db: AsyncSession, chapter_id: str) -> bool:
    """直接创建的画布没有方案。已交付的流程仅在其交付目标仍属于本章时计入。"""
    delivered = delivered_chapter_canvases().where(Chapter.id == chapter_id).subquery()
    plans = select(StoryboardDraft.id).where(
        StoryboardDraft.chapter_id == chapter_id,
        (StoryboardDraft.stage != 'delivered') | StoryboardDraft.canvas_id.in_(select(delivered.c.id)),
    )
    formal = select(ShootingPlan.id).where(ShootingPlan.chapter_id == chapter_id)
    return bool(await db.scalar(select(formal.exists())) or await db.scalar(select(plans.exists())))


async def canvas_counts(db: AsyncSession, chapter_ids: list[str]) -> dict[str, int]:
    """章节列表和概览一次聚合当前页的正式画布数量。"""
    if not chapter_ids:
        return {}
    rows = delivered_chapter_canvases().where(Chapter.id.in_(chapter_ids)).subquery()
    return dict((await db.execute(select(rows.c.chapter_id, func.count()).group_by(rows.c.chapter_id))).all())


async def chapter_canvas_page(db: AsyncSession, project_id: str, chapter_id: str, page: int, focus: str | None,
                              q: str | None = None):
    """返回编辑器时按当前稳定排序定位画布。只为目标页读取文档摘要。"""
    scope = (Chapter.project_id == project_id, Chapter.id == chapter_id)
    if not await db.scalar(select(Chapter.id).where(*scope)):
        raise HTTPException(404, 'Chapter not found in project')
    selected = delivered_chapter_canvases().where(*scope)
    if q and q.strip():
        name = GenerationCanvas.document['name'].as_string()
        selected = selected.where(func.lower(name).contains(q.strip().lower(), autoescape=True))
    rows = selected.subquery()
    total = await db.scalar(select(func.count()).select_from(rows))
    order = (rows.c.updated_at.desc(), rows.c.id.desc())
    if focus:
        ranked = select(rows.c.id, func.row_number().over(order_by=order).label('position')).subquery()
        position = await db.scalar(select(ranked.c.position).where(ranked.c.id == focus))
        if position:
            page = (position - 1) // PAGE_SIZE + 1
    page = min(page, max(1, (total + PAGE_SIZE - 1) // PAGE_SIZE))
    ids = (await db.scalars(select(rows.c.id).order_by(*order).offset((page - 1) * PAGE_SIZE).limit(PAGE_SIZE))).all()
    summaries = await db.execute(select(
        GenerationCanvas.id, GenerationCanvas.revision, GenerationCanvas.updated_at,
        GenerationCanvas.document['name'].as_string().label('name'),
        GenerationCanvas.document['storyboard']['scenes'].label('scenes'),
        GenerationCanvas.document['cover_file_id'].as_string().label('cover_file_id'),
    ).where(GenerationCanvas.id.in_(ids), GenerationCanvas.project_id == project_id))
    by_id = {}
    for row in summaries.mappings():
        fields = dict(row)
        scenes = fields.pop('scenes') or []
        summary = scenes[0]['title'] if scenes else None
        if len(scenes) > 1:
            generated = sum(bool(scene.get('task_id') or scene.get('shot_ids')) for scene in scenes)
            summary = f'已生成 {generated}/{len(scenes)} 场'
        # 旧流程交付后只留画布，任务编号或仅有场次卡都不足以证明分镜已经加入。
        by_id[row['id']] = ChapterCanvasSummary(
            **fields, scene_summary=summary, scene_count=len(scenes) or None,
            storyboard_scene_count=sum(bool(scene.get('shot_ids')) for scene in scenes) if scenes else None,
        )
    return [by_id[key] for key in ids if key in by_id], page, total


async def create_chapter_canvas(db: AsyncSession, project_id: str, chapter_id: str, request_id: UUID) -> CanvasRead:
    """锁定同章创建请求。回执只记录目标身份，正文只保存到固定原文卡。"""
    scope = (Chapter.id == chapter_id, Chapter.project_id == project_id)
    if db.get_bind().dialect.name == 'sqlite':
        await db.execute(update(Chapter).where(*scope).values(updated_at=Chapter.updated_at))
    chapter = await db.scalar(select(Chapter).where(*scope).with_for_update())
    if not chapter:
        raise HTTPException(404, 'Chapter not found in project')
    store = CanvasStore(db, chapter.project_id)
    digest = store.command_digest({'chapter': chapter.id, 'project': chapter.project_id, 'request': str(request_id)})
    canvas_id = uuid5(NAMESPACE_URL, f'chapter-canvas:{digest}').hex
    receipt = await store.save_receipt(canvas_id, DELIVERY_RECEIPT, digest)
    if receipt:
        return await store.read(receipt['canvas_id'])
    version = sha256(chapter.raw_text.encode()).hexdigest()
    basis = CreativeBasisCard(id=uuid4().hex, text=chapter.raw_text, selection_start=0,
                              selection_end=len(chapter.raw_text), source_locator=f'{chapter.title} · {version[:8]}')
    current = canvas_basis(chapter, storyboard=False)
    source = CanvasFixedSource(
        card_id=basis.id, chapter_id=chapter.id, chapter_version=version, whole_chapter=True,
        source_explanations=current.source_explanations, source_identities=current.source_identities,
        source_classifications=current.source_classifications, direct_understanding=current.understanding)
    await store.create(chapter.allocate_canvas_name(), scene=SceneCanvasSeed(
        sequence_id=None, basis=basis, canvas_id=canvas_id, fixed_source=source))
    await store.record_save_receipt(canvas_id, DELIVERY_RECEIPT, digest, {'canvas_id': canvas_id})
    return await store.read(canvas_id)


def canvas_reading(reading):
    """仅保留可采用的理解，排除未决问题。空快照与历史缺失需区分。"""
    return None if reading is None else {key: reading[key] for key in (
        'mentions', 'references', 'blanks', 'events', 'decisions') if reading.get(key)}


def canvas_basis(chapter: Chapter, storyboard: bool) -> ChapterCanvasBasis:
    """按创建路径筛选最新正式内容，不领取编辑权或触发分析。"""
    reading = adopted_understanding(chapter)
    notes = storyboard_explanations(chapter) if storyboard else explanation_basis(chapter)['items']
    return ChapterCanvasBasis(text=chapter.raw_text, source_explanations=notes,
                              source_identities=reading['identities'], source_classifications=reading['classifications'],
                              understanding=canvas_reading(reading))

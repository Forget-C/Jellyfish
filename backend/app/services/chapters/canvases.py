"""以保存的整章正文创建独立画布。"""
from datetime import UTC, datetime
from hashlib import sha256
from uuid import NAMESPACE_URL, UUID, uuid4, uuid5

from fastapi import HTTPException
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.studio import Chapter
from app.schemas.generation_canvas import CanvasFixedSource, CanvasRead, CreativeBasisCard
from app.services.generation_canvas.store import CanvasStore, SceneCanvasSeed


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
    receipt = await store.save_receipt(canvas_id, 'chapter-create', digest)
    if receipt:
        return await store.read(receipt['canvas_id'])
    if not chapter.raw_text.strip():
        raise HTTPException(422, '请先保存章节原文')
    version = sha256(chapter.raw_text.encode()).hexdigest()
    basis = CreativeBasisCard(id=uuid4().hex, text=chapter.raw_text, selection_start=0,
                              selection_end=len(chapter.raw_text), source_locator=f'{chapter.title} · {version[:8]}')
    source = CanvasFixedSource(card_id=basis.id, chapter_id=chapter.id, chapter_version=version, whole_chapter=True)
    await store.create(f'画布-{datetime.now(UTC):%Y%m%d-%H%M%S}', scene=SceneCanvasSeed(
        sequence_id=None, basis=basis, canvas_id=canvas_id, fixed_source=source))
    await store.record_save_receipt(canvas_id, 'chapter-create', digest, {'canvas_id': canvas_id})
    return await store.read(canvas_id)

"""List persisted media from the scoped canvas, including historical outputs."""

from collections import defaultdict
from datetime import UTC

from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import and_, or_, select, union_all
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.generation_canvas import CanvasResultSet, CanvasRunNode, GenerationCanvas
from app.models.studio import Chapter, FileItem
from app.models.studio_file_usages import FileUsage
from app.models.task import Task
from app.models.types import FileType
from app.schemas.canvas_files import CanvasFilePage, CanvasFileRead, CanvasFileSource, CanvasFileUsage, CanvasFileUsageFilter
from app.schemas.common import Pagination
from app.schemas.studio.files import FileCanvasLocation
from app.services.generation_canvas.catalog import CARD_TITLES
from app.services.generation_canvas.file_usage import current_file_usage
from app.services.generation_canvas.store import CanvasStore, free_canvas_scope
from app.services.studio.project_access import allows_chapter
from app.services.studio.file_history_impacts import material_notes
from app.services.studio.file_access import file_condition
from app.services.studio.file_scope import FREE_CANVAS_MCP, project_private_file_ids
from app.services.studio.files import thumbnail_url
from app.services.task_service import CANVAS_MEDIA_PROCESSING


async def _generation_sources(db: AsyncSession, canvas_id: str):
    origins = defaultdict(set)
    records = union_all(
        select(CanvasRunNode.card_id, CanvasRunNode.outputs).where(CanvasRunNode.canvas_id == canvas_id),
        select(CanvasResultSet.card_id, CanvasResultSet.outputs).where(CanvasResultSet.canvas_id == canvas_id),
    )
    for card_id, outputs in await db.execute(records):
        for output in outputs:
            if output.get('file_id') and output.get('modality') in ('image', 'video', 'audio'):
                origins[output['file_id']].add(card_id)
    return origins


async def _processing_sources(db: AsyncSession, canvas: GenerationCanvas, origins) -> None:
    canvas_id = canvas.id
    prefix = f'{canvas_id}:'
    # Legacy refs keep the file ID; current refs keep the card ID alongside the usage's file ID.
    origin_prefixes = tuple(prefix + kind for kind in ('media:', 'processor:', 'frame:'))
    usages = select(FileUsage.file_id, FileUsage.usage_kind, FileUsage.source_ref, Task.input_snapshot).outerjoin(
        Task, (Task.id == FileUsage.file_id) & (Task.kind == CANVAS_MEDIA_PROCESSING),
    ).where(FileUsage.project_id == canvas.project_id, FileUsage.usage_kind == 'generation_upload',
            or_(*(FileUsage.source_ref.startswith(origin, autoescape=True) for origin in origin_prefixes)))
    picked = {data['file_id']: card_id for card_id, data in (canvas.frame_selections or {}).items()}
    prepared = {card['file_id']: card['frame_origin']['source_card_id']
                for card in canvas.document.get('cards', []) if card.get('file_id') and card.get('frame_origin')}
    for file_id, usage_kind, ref, processing in await db.execute(usages):
        if usage_kind != 'generation_upload' or not ref.startswith(origin_prefixes):
            continue
        kind, source = ref.removeprefix(prefix).split(':', 1)
        card_ids = origins[file_id]
        if kind == 'media':
            card_ids.add(source)
        elif kind == 'processor' and processing and processing.get('canvas_id') == canvas_id:
            card_ids.add(processing['card_id'])
        elif kind == 'processor' and file_id in picked:
            card_ids.add(picked[file_id])
        elif kind == 'frame' and file_id in prepared:
            card_ids.add(prepared[file_id])


async def canvas_file_origins(db: AsyncSession, canvas: GenerationCanvas, *, include_external: bool = False) -> dict[str, set[str]]:
    """Identify canvas-produced media independently of current file availability."""
    origins = await _generation_sources(db, canvas.id)
    await _processing_sources(db, canvas, origins)
    # 浏览和导出可包含指定的外部成果，跨画布选材仍只认画布自产文件。
    if include_external:
        for shot in canvas.document.get('cards', []):
            if shot.get('type') != 'direction.shot':
                continue
            for plan in (shot, *shot.get('alternatives', [])):
                for position in plan.get('production_positions', []):
                    if pick := position.get('selection'):
                        origins[pick['file_id']].add(pick['card_id'])
                    for source in position.get('external_sources', []):
                        origins[source['file_id']].add(source['card_id'])
    if db.info.get(FREE_CANVAS_MCP):
        file_ids = list(origins)
        for offset in range(0, len(file_ids), 1000):
            for file_id in await project_private_file_ids(db, file_ids[offset:offset + 1000]):
                origins.pop(file_id)
    return origins


def _source_view(canvas: GenerationCanvas, card_id: str, cards: dict) -> CanvasFileSource:
    card = cards.get(card_id) or {}
    name = canvas.document.get('display_titles', {}).get(f'card:{card_id}') or card.get('name') or CARD_TITLES.get(card.get('type'))
    return CanvasFileSource(card_id=card_id, name=name or card_id, deleted=card_id not in cards)


async def _matching_files(db: AsyncSession, canvas: GenerationCanvas, *, media_type: FileType | None,
                          source_card_id: str | None, usage_status: CanvasFileUsageFilter | None):
    origins = await canvas_file_origins(db, canvas, include_external=True)
    file_ids = list(origins)
    # Query metadata in chunks so long-running canvases stay within bound-parameter limits.
    files = []
    for offset in range(0, len(file_ids), 1000):
        files.extend(await db.scalars(select(FileItem).where(
            FileItem.id.in_(file_ids[offset:offset + 1000]), await file_condition(db),
            FileItem.deleted_at.is_(None), FileItem.delete_requested_at.is_(None),
        )))
    candidates = [file for file in files if (media_type is None or file.type == media_type)
                  and (source_card_id is None or source_card_id in origins[file.id])]
    usage = await current_file_usage(db, canvas, {file.id for file in candidates})
    filtered = [file for file in candidates if usage_status is None
                or bool(usage.get(file.id)) == (usage_status == 'in_use')]
    filtered.sort(key=lambda file: (file.created_at, file.id), reverse=True)
    return files, origins, filtered, usage


async def select_canvas_file_ids(db: AsyncSession, project_id: str, canvas_id: str, *,
                                 media_type: FileType | None, source_card_id: str | None,
                                 usage_status: CanvasFileUsageFilter | None) -> list[str]:
    """Resolve all matching file identities in one request, independent of list pagination."""
    canvas = await CanvasStore(db, project_id).get(canvas_id)
    _, _, filtered, _ = await _matching_files(db, canvas, media_type=media_type, source_card_id=source_card_id,
                                              usage_status=usage_status)
    return [file.id for file in filtered]


async def list_canvas_files(db: AsyncSession, project_id: str, canvas_id: str, *,
                            media_type: FileType | None, source_card_id: str | None,
                            page: int, page_size: int, usage_status: CanvasFileUsageFilter | None = None) -> CanvasFilePage:
    canvas = await CanvasStore(db, project_id).get(canvas_id)
    files, origins, filtered, usage = await _matching_files(
        db, canvas, media_type=media_type, source_card_id=source_card_id, usage_status=usage_status)
    cards = {card['id']: card for card in canvas.document.get('cards', [])}
    sources = {card_id: _source_view(canvas, card_id, cards)
               for file in files for card_id in origins[file.id]}
    start = (page - 1) * page_size
    items = [CanvasFileRead(
        file_id=file.id, name=file.display_name, media_type=file.type,
        created_at=file.created_at.replace(tzinfo=UTC) if file.created_at.tzinfo is None else file.created_at,
        thumbnail=thumbnail_url(file.id) if file.thumbnail_key else None,
        sources=[sources[card_id] for card_id in sorted(origins[file.id])],
        used_by=[CanvasFileUsage(card_id=card_id, name=_source_view(canvas, card_id, cards).name, reasons=sorted(reasons))
                 for card_id, reasons in usage.get(file.id, {}).items()],
    ) for file in filtered[start:start + page_size]]
    return CanvasFilePage(items=items, sources=sorted(sources.values(), key=lambda source: (source.name, source.card_id)),
                          pagination=Pagination(page=page, page_size=page_size, total=len(filtered),
                                                max_page=max(1, (len(filtered) + page_size - 1) // page_size)))


async def canvas_usage_chapter(db, canvas) -> Chapter | None:
    """核对固定来源身份。无法核实的画布不能作为文件闲置或允许移除的依据。"""
    source = canvas.document.get('fixed_source') if isinstance(canvas.document, dict) else None
    if source is None:
        return None
    chapter_id = source.get('chapter_id') if isinstance(source, dict) else None
    chapter = await db.get(Chapter, chapter_id) if isinstance(chapter_id, str) and chapter_id else None
    if (not chapter or chapter.id != chapter_id or chapter.project_id != canvas.project_id
            or not await allows_chapter(db, chapter, 'read')):
        raise HTTPException(409, '无法核实画布来源')
    return chapter


async def canvas_locations(
    db, scopes: dict[str, set[str]], *, notes: dict[str, dict[str, str]] | None = None,
    visible: dict[str, GenerationCanvas] | None = None,
) -> tuple[dict[str, list[FileCanvasLocation]], set[str]]:
    """只在已获准的范围内重算卡片用途。旧文档无法核实时保留未知状态。"""
    projects = defaultdict(set)
    for file_id, scope in scopes.items():
        for project_id in scope:
            projects[project_id].add(file_id)
    query = select(GenerationCanvas).where(or_(
        and_(GenerationCanvas.kind == 'scene', GenerationCanvas.project_id.in_(projects.keys())),
        and_(GenerationCanvas.kind == 'free', GenerationCanvas.project_id.is_(None), *free_canvas_scope(db)),
    )).order_by(GenerationCanvas.id)
    locations = {key: [] for key in scopes}
    incomplete = set()
    for canvas in await db.scalars(query):
        ids = projects[canvas.project_id] if canvas.project_id else scopes.keys()
        try:
            chapter = await canvas_usage_chapter(db, canvas)
            selections = defaultdict(list)
            usage = await current_file_usage(db, canvas, ids, selections=selections)
        except (HTTPException, ValidationError):
            incomplete.update(ids)
            continue
        if visible is not None:
            visible[canvas.id] = canvas
        if notes is not None:
            for file_id, text in material_notes(canvas.document).items():
                if file_id in ids:
                    notes.setdefault(file_id, {})[canvas.id] = text
        cards = {card['id']: card for card in canvas.document['cards']}
        cover = canvas.document.get("cover_file_id")
        if cover and cover in ids:
            locations[cover].append(FileCanvasLocation(
                project_id=canvas.project_id, chapter_id=chapter.id if chapter else None,
                chapter_title=chapter.title if chapter else None, canvas_id=canvas.id,
                canvas_name=canvas.document["name"], card_id="", card_name="", kind="cover",
            ))
        for file_id, uses in usage.items():
            for card_id, reasons in uses.items():
                for reason in sorted(reasons):
                    location = FileCanvasLocation(
                        project_id=canvas.project_id, chapter_id=chapter.id if chapter else None,
                        chapter_title=chapter.title if chapter else None, canvas_id=canvas.id,
                        canvas_name=canvas.document['name'], card_id=card_id,
                        card_name=_source_view(canvas, card_id, cards).name, kind=reason,
                    )
                    # 画布内按卡片归纳，全局按拍法与制作位置分别计数。
                    if reason == 'selection':
                        for pick in selections[file_id, card_id]:
                            locations[file_id].append(location.model_copy(update={
                                'position_id': pick.position_id, 'alternative_id': pick.alternative_id,
                                'selection_ref': pick.source_ref,
                            }))
                    else:
                        locations[file_id].append(location)
    return locations, incomplete

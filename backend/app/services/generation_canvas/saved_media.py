"""画布保存的固定媒体清单、文件校验及内容保护；不解析来源当前输出。"""
from dataclasses import dataclass
from fastapi import HTTPException
from sqlalchemy import select
from app.models.studio import FileUsage
from app.schemas.generation_canvas import CanvasDocument, MediaContentCard, NamedImageReferenceCard
from app.services.generation_canvas.errors import diagnostic
from app.services.studio.file_scope import FREE_CANVAS_MCP, project_private_file_ids
from app.services.studio.file_usages import upsert_file_usage
from app.services.studio.files import require_available_file


async def register_processed_media(db, *, file_id, project_id, canvas_id, card_id):
    """保留画布来源，项目内独立保存的处理成果在删除来源画布后仍可重选。"""
    await upsert_file_usage(db, file_id=file_id, project_id=project_id, chapter_id=None,
                            usage_kind='generation_upload', source_ref=f'{canvas_id}:media:{card_id}')
    if project_id:
        await upsert_file_usage(db, file_id=file_id, project_id=project_id, chapter_id=None,
                                usage_kind='generated')


@dataclass(frozen=True)
class SavedMediaReference:
    """每个持久引用位置独立保留文件、保护位置和原有文件诊断信息。"""
    file_id: str
    expected_type: str
    source_ref: str
    target: dict
    foreign_project_message: str
    position_id: str | None = None
    alternative_id: str | None = None


def shot_reference_ids(basis):
    """按镜头卡保护实际采用的原件。参与者与动作片段分别留在交付依据中。"""
    images = {row.reference_file_id for row in basis.appearances if row.reference_file_id}
    images.update(item.file_id for item in basis.incoming_bridges.values() if item.kind == "alternative")
    if basis.shot.staging:
        for player in basis.shot.staging.players:
            for slot in (player, *player.spans):
                if slot.reference and not isinstance(slot.reference, str):
                    images.add(slot.reference.file_id)
    return sorted(images)


def collect_media_references(document: CanvasDocument) -> dict[str, list[SavedMediaReference]]:
    """按文档顺序收集，不校验或去重；重复示例 ID 仍交由原业务流程判断。"""
    result = {}
    for card in document.cards:
        source_ref = f'{document.id}:{card.id}'
        refs = []
        if isinstance(card, NamedImageReferenceCard) and card.image_binding:
            refs.append(SavedMediaReference(card.image_binding.file_id, 'image', source_ref,
                {'card_id': card.id}, '文件不属于当前项目'))
        if isinstance(card, MediaContentCard) and card.file_id:
            refs.append(SavedMediaReference(card.file_id, card.type.split('.')[1], source_ref,
                {'card_id': card.id, 'path': ['file_id']}, '文件不属于当前项目'))
        if card.type == 'direction.shot' and document.fixed_source:
            basis = document.fixed_source.shot_basis.get(card.id)
            if basis:
                refs.extend(SavedMediaReference(file_id, 'image', source_ref,
                    {'card_id': card.id, 'path': ['shot_basis', card.id]}, '参考图不属于当前项目')
                    for file_id in shot_reference_ids(basis))
        result[card.id] = refs
    # source_ref 限长 128，位置身份包含镜头、拍法和位置，不能用展示序号。
    from app.services.generation_canvas.shot_selections import selected_positions
    from app.services.generation_canvas.execution_basis import digest
    for key, item in selected_positions(document):
        result[key[0]].append(SavedMediaReference(
            item.selection.file_id, item.selection.modality, f'{document.id}:pick:{digest(key)}',
            {'card_id': key[0], 'path': ['production_positions', item.position_id, 'selection']},
            '选片文件不属于当前项目', position_id=item.position_id, alternative_id=key[2]))
    if document.cover_file_id:
        result[''] = [SavedMediaReference(document.cover_file_id, 'image', f'{document.id}:cover',
            {'path': ['cover_file_id']}, '封面文件不属于当前项目')]
    return result


async def require_external_canvas_media(db, references: dict[str, list[SavedMediaReference]]) -> None:
    """Reject project files for MCP even if a legacy canvas already references them."""
    if not db.info.get(FREE_CANVAS_MCP):
        return
    slots = {reference.file_id: reference.target for refs in references.values() for reference in refs}
    private = await project_private_file_ids(db, slots.keys())
    if private:
        target = next(target for file_id, target in slots.items() if file_id in private)
        raise diagnostic('INVALID_MEDIA_FILE', '文件不在自由画布的可用范围内', target)


async def validate_media_file(db, project_id: str | None, reference: SavedMediaReference) -> None:
    """在调用方原校验阶段锁定文件、核实类型及项目归属，保留原诊断。"""
    try:
        await require_available_file(db, file_id=reference.file_id, expected_type=reference.expected_type)
    except HTTPException as exc:
        raise diagnostic('INVALID_MEDIA_FILE', str(exc.detail), reference.target) from exc
    if project_id is not None and not await db.scalar(select(FileUsage.id).where(
            FileUsage.file_id == reference.file_id, FileUsage.project_id == project_id).limit(1)):
        raise diagnostic('INVALID_MEDIA_FILE', reference.foreign_project_message, reference.target)


async def replace_canvas_content_usages(db, project_id: str | None, canvas_id: str,
                                       references: dict[str, list[SavedMediaReference]]) -> None:
    """全部校验成功后，在调用方事务内替换本画布保护，不提交事务或修改其他保护。"""
    pending = {(ref.file_id, ref.source_ref) for refs in references.values() for ref in refs}
    # 仅替换发生变化的保护。保留失权文件原有行，不重新登记或授予任何访问权限。
    existing = await db.scalars(select(FileUsage).where(
        FileUsage.project_id == project_id, FileUsage.usage_kind == 'canvas_content',
        FileUsage.source_ref.startswith(f'{canvas_id}:', autoescape=True)))
    for row in existing:
        key = (row.file_id, row.source_ref)
        if key in pending:
            pending.remove(key)
        else:
            await db.delete(row)
    for file_id, source_ref in sorted(pending):
        await upsert_file_usage(db, file_id=file_id, project_id=project_id,
                                chapter_id=None, usage_kind='canvas_content', source_ref=source_ref)


async def release_processed_media(db, canvas):
    """仅解除可核实的项目处理来源。旧版没有独立归属，未知登记仍按原范围保护。"""
    from app.models.task import Task
    from app.services.task_service import CANVAS_MEDIA_PROCESSING

    prefix = f'{canvas.id}:'
    rows = (await db.scalars(select(FileUsage).where(
        FileUsage.project_id == canvas.project_id, FileUsage.usage_kind == 'generation_upload',
        FileUsage.source_ref.startswith(prefix, autoescape=True)).order_by(FileUsage.file_id))).all()
    if not rows:
        return
    files = {row.file_id for row in rows}
    registered = set(await db.scalars(select(FileUsage.file_id).where(
        FileUsage.file_id.in_(files), FileUsage.project_id == canvas.project_id,
        FileUsage.usage_kind == 'generated', FileUsage.source_ref == '')))
    sources = {(selection['file_id'], card_id) for card_id, selection in (canvas.frame_selections or {}).items()}
    sources.update((card['file_id'], card['frame_origin']['source_card_id'])
                   for card in canvas.document.get('cards', []) if card.get('file_id') and card.get('frame_origin'))
    tasks = await db.execute(select(Task.id, Task.input_snapshot, Task.result).where(
        Task.id.in_(files), Task.kind == CANVAS_MEDIA_PROCESSING, Task.project_id == canvas.project_id))
    sources.update((file_id, snapshot.get('card_id')) for file_id, snapshot, result in tasks
                   if snapshot.get('canvas_id') == canvas.id and (result or {}).get('file_id') == file_id)
    for row in rows:
        if not row.source_ref.startswith(prefix):
            continue
        kind, _, source = row.source_ref[len(prefix):].partition(':')
        if kind == 'media' and source:
            verified = (row.file_id, source) in sources
        elif kind in {'processor', 'frame'} and source == row.file_id:
            verified = any(file_id == row.file_id for file_id, _ in sources)
        else:
            continue
        if row.file_id not in registered:
            if not verified:
                continue
            await upsert_file_usage(db, file_id=row.file_id, project_id=canvas.project_id,
                                    chapter_id=None, usage_kind='generated')
            registered.add(row.file_id)
        await db.delete(row)

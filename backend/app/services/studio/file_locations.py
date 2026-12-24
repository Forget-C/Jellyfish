"""文件详情中的业务位置只取自实际使用方，目录登记不参与累加。"""

from sqlalchemy import or_, select

from app.core.tenant_access import TenantAsyncSession
from app.core.contracts.file_service import FileUsageRecord
from app.models.directing import CutFrame, CutTakeReference, DirectingRevision, ProjectStyleRecord, Sequence, Take
from app.models.studio import Chapter, Project
from app.schemas.studio.files import FileAssetLocation, FileFixedLocation
from app.services.studio.entity_specs import entity_spec
from app.services.studio.project_access import readable_projects
from app.services.studio.resource_references import saved_reference_matches


async def asset_locations(db: TenantAsyncSession, file_id: str) -> list[FileAssetLocation]:
    """按图片成员定位，使用方所属项目与文件本身的归属分别授权。"""
    projects = await readable_projects(db)
    covers = select(Project.id, Project.name).where(
        Project.id.in_(projects), Project.cover_file_id == file_id,
    ).order_by(Project.id)
    result = [
        FileAssetLocation(kind="cover", project_id=pid, project_name=name, asset_id=pid, asset_name=name)
        for pid, name in await db.execute(covers)
    ]
    for kind in ("actor", "character", "scene", "prop", "costume"):
        spec = entity_spec(kind)
        model, image = spec.model, spec.image_model
        owners = select(model.id, model.name, model.project_id, Project.name).select_from(model).outerjoin(
            Project, Project.id == model.project_id,
        ).where(or_(model.project_id.is_(None), model.project_id.in_(projects))).order_by(model.id)
        query = owners.add_columns(image.id).join(
            image, getattr(image, spec.id_field) == model.id,
        ).where(image.file_id == file_id).order_by(image.id)
        for owner, name, pid, project, member in await db.execute(query):
            result.append(FileAssetLocation(
                kind=kind, project_id=pid, project_name=project, asset_id=owner, asset_name=name, image_id=member,
            ))
        references = owners.add_columns(model.references).where(
            saved_reference_matches(db, model, {"file_id": file_id}),
        )
        for owner, name, pid, project, entries in await db.execute(references):
            seen = set()
            for entry in entries:
                if not isinstance(entry, dict) or entry.get("file_id") != file_id:
                    continue
                role, source = entry.get("role"), entry.get("source_image_id")
                if (role, source) in seen:
                    continue
                seen.add((role, source))
                result.append(FileAssetLocation(
                    kind=kind, project_id=pid, project_name=project, asset_id=owner, asset_name=name,
                    reference_role=role, source_image_id=source,
                ))
    return result


def _mentions_file(value, file_id: str) -> bool:
    """只核对固定正文中结构化的原件字段，不匹配备注文本或相似编号。"""
    if isinstance(value, dict):
        return (value.get("file_id") == file_id or value.get("preview_file_id") == file_id
                or any(_mentions_file(child, file_id) for child in value.values()))
    return isinstance(value, list) and any(_mentions_file(child, file_id) for child in value)


async def _revision_uses_file(db, row, file_id):
    """剪辑使用选中的 Take，提示词沿用指定计划单元，二者未必在正文重复存文件 ID。"""
    if _mentions_file(row.body, file_id):
        return True
    if await db.scalar(select(CutTakeReference.take_id).join(
        Take, Take.id == CutTakeReference.take_id,
    ).where(CutTakeReference.revision_id == row.record_id, Take.sequence_id == row.sequence_id,
            Take.file_id == file_id).limit(1)):
        return True
    if row.revision_kind != "prompt" or not isinstance(row.body, dict):
        return False
    plan = await db.scalar(select(DirectingRevision.payload).where(
        DirectingRevision.id == row.body.get("plan_revision_id"),
        DirectingRevision.sequence_id == row.sequence_id, DirectingRevision.kind == "plan",
    ))
    return isinstance(plan, dict) and any(
        isinstance(unit, dict) and unit.get("id") == row.body.get("unit_id")
        and _mentions_file(unit.get("references"), file_id) for unit in plan.get("units") or []
    )


async def fixed_locations(
    db: TenantAsyncSession, file_id: str, usages: list[FileUsageRecord],
) -> tuple[list[FileFixedLocation], list[int]]:
    """Take 和剪辑帧独立于目录保留。可由调用方填写的来源须与真实记录相符。"""
    projects = await readable_projects(db)
    pending = {
        (row.project_id, row.chapter_id, row.usage_kind, row.source_ref): row.id
        for row in usages if row.usage_kind in ("directing_take", "directing_reference")
    }
    result = []
    scene = select(
        Project.id.label("project_id"), Project.name.label("project_name"),
        Chapter.id.label("chapter_id"), Chapter.title.label("chapter_title"),
        Sequence.id.label("sequence_id"), Sequence.title.label("sequence_title"),
    ).select_from(Sequence).join(Chapter, Chapter.id == Sequence.chapter_id).join(
        Project, Project.id == Chapter.project_id,
    ).where(Project.id.in_(projects))
    for model, kind in ((Take, "take"), (CutFrame, "frame")):
        query = scene.join(model, model.sequence_id == Sequence.id).add_columns(model.id.label("record_id"))
        if model is CutFrame:
            query = query.add_columns(CutFrame.take_id, CutFrame.at_ms)
        for row in (await db.execute(query.where(model.file_id == file_id).order_by(model.id))).mappings():
            result.append(FileFixedLocation(kind=kind, **row))
            key = ("directing_take", row.record_id) if model is Take else (
                "directing_reference", f"frame:{row.take_id}:{row.at_ms}",
            )
            pending.pop((row.project_id, row.chapter_id, *key), None)

    for model, kind, usage_kind in (
        (Take, "annotation", "directing_take"), (DirectingRevision, "revision", "directing_reference"),
    ):
        refs = [ref for _, _, usage, ref in pending if usage == usage_kind]
        if not refs:
            continue
        body = Take.annotation if model is Take else DirectingRevision.payload
        query = scene.join(model, model.sequence_id == Sequence.id).add_columns(
            model.id.label("record_id"), body.label("body"),
        ).where(model.id.in_(refs)).order_by(model.id)
        if model is DirectingRevision:
            query = query.add_columns(DirectingRevision.kind.label("revision_kind"))
        for row in (await db.execute(query)).mappings():
            key = (row.project_id, row.chapter_id, usage_kind, row.record_id)
            if key not in pending:
                continue
            if (_mentions_file(row.body, file_id) if model is Take else await _revision_uses_file(db, row, file_id)):
                pending.pop(key)
                result.append(FileFixedLocation(kind=kind, **row))

    styles = [ref[6:] for _, _, usage, ref in pending if usage == "directing_reference" and ref.startswith("style:")]
    if styles:
        query = select(ProjectStyleRecord, Project.name).join(
            Project, Project.id == ProjectStyleRecord.project_id,
        ).where(Project.id.in_(projects), ProjectStyleRecord.id.in_(styles)).order_by(ProjectStyleRecord.id)
        for style, name in await db.execute(query):
            key = (style.project_id, None, "directing_reference", "style:" + style.id)
            if key in pending and _mentions_file(style.payload, file_id):
                pending.pop(key)
                result.append(FileFixedLocation(
                    kind="style", record_id=style.id, project_id=style.project_id, project_name=name,
                ))
    return result, sorted(pending.values())

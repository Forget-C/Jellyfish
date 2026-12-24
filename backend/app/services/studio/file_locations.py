"""文件详情中的业务位置只取自实际使用方，目录登记不参与累加。"""

from sqlalchemy import or_, select

from app.core.tenant_access import TenantAsyncSession
from app.models.studio import Project
from app.schemas.studio.files import FileAssetLocation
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

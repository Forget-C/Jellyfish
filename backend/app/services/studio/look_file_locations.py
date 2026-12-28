"""按实际套别、图片和借用方投影文件用途，目录和详情共用同一可见范围。"""

from collections import defaultdict

from sqlalchemy import select

from app.models.character_looks import BorrowedLookImage, CharacterLook, CharacterLookImage
from app.models.studio import Character, Project
from app.schemas.studio.files import FileAssetLocation
from app.services.studio.resource_references import saved_reference_matches


async def look_file_locations(db, ids, projects):
    """借图必须与来源成员、原件和所属项目同时吻合。无法核实的引用只阻止闲置判断。"""
    result = defaultdict(list)
    blocked = await db.blocked_portrait_files(ids)
    owners = select(Character.id, Character.name, Project.id, Project.name).select_from(Character).join(
        Project, Project.id == Character.project_id,
    )
    looks = owners.join(CharacterLook, CharacterLook.character_id == Character.id).add_columns(
        CharacterLook.id, CharacterLook.name,
    )
    members = looks.join(CharacterLookImage, CharacterLookImage.look_id == CharacterLook.id).add_columns(
        CharacterLookImage.id, CharacterLookImage.file_id, CharacterLookImage.view_angle,
    ).where(CharacterLookImage.file_id.in_(ids)).order_by(CharacterLookImage.id)
    sources = {}
    for role, name, pid, title, look, label, image, key, angle in await db.execute(members):
        if pid not in projects:
            blocked.add(key)
            continue
        location = FileAssetLocation(
            kind="character", asset_id=role, asset_name=name, project_id=pid, project_name=title,
            look_id=look, look_name=label, look_image_id=image, view_angle=angle,
        )
        result[key].append(location)
        sources[image] = key, location

    borrowed = owners.join(BorrowedLookImage, BorrowedLookImage.character_id == Character.id).add_columns(
        BorrowedLookImage.image_id, BorrowedLookImage.file_id, BorrowedLookImage.purpose,
    ).where(BorrowedLookImage.file_id.in_(ids)).order_by(Character.id, BorrowedLookImage.image_id)
    for role, name, pid, _, image, key, purpose in await db.execute(borrowed):
        original, source = sources.get(image, (None, None))
        if not source or original != key or source.project_id != pid or source.asset_id == role:
            blocked.add(key)
            continue
        result[key].append(source.model_copy(update={
            "asset_id": role, "asset_name": name, "borrowed": True, "borrowed_purpose": purpose,
        }))

    references = looks.add_columns(CharacterLook.references).where(CharacterLook.references.is_not(None))
    if len(ids) == 1:
        references = references.where(saved_reference_matches(db, CharacterLook, {"file_id": next(iter(ids))}))
    for role, name, pid, title, look, label, entries in await db.execute(references.order_by(CharacterLook.id)):
        seen = set()
        for entry in entries or []:
            if not isinstance(entry, dict) or entry.get("file_id") not in ids:
                continue
            key, purpose, member = entry["file_id"], entry.get("role"), entry.get("source_image_id")
            if pid not in projects:
                blocked.add(key)
            elif (key, purpose, member) not in seen:
                seen.add((key, purpose, member))
                result[key].append(FileAssetLocation(
                    kind="character", asset_id=role, asset_name=name, project_id=pid, project_name=title,
                    look_id=look, look_name=label, reference_role=purpose, source_image_id=member,
                    view_angle=entry.get("view_angle"),
                ))
    return result, blocked

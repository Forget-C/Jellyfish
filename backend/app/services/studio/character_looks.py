"""定妆照和首张有效图片作为一个事务发布。"""
from hashlib import sha256
from pathlib import Path
from uuid import uuid4

from anyio import to_thread

from fastapi import HTTPException, UploadFile
from sqlalchemy import select
from starlette.datastructures import Headers

from app.core.contracts.storage import StorageFailure
from app.core.tenant_access import TenantAsyncSession
from app.models.character_looks import CharacterLook, CharacterLookImage
from app.models.studio import Actor, Character, FileItem
from app.schemas.studio.character_looks import LookViewAngle, LookImageSelection
from app.schemas.studio.character_looks import CastingDifference, CharacterLookPatch, CharacterLookRead, LookEditValues, LookImageRead
from app.services.studio.asset_access import require_asset_scope
from app.services.studio.files import require_available_file, upload_file
from app.services.studio.person_receipts import claim_person_request
from app.services.studio.resource_references import validate_resource_references
from app.services.studio.image_upload import MAX_IMAGE_BYTES, image_format


async def require_character(db: TenantAsyncSession, character_id: str, *, write: bool, stable_read: bool = False) -> Character:
    """沿角色核权。多次查询交付状态时持共享锁，与同一角色的写入互斥。"""
    lock = {"read": True} if stable_read and not write else write
    role = await db.get(Character, character_id, with_for_update=lock, populate_existing=bool(lock))
    if role is None or role.id != character_id:
        raise HTTPException(404, "角色不存在")
    await require_asset_scope(db, role.project_id, "update" if write else "read")
    return role


def read_look(look: CharacterLook) -> CharacterLookRead:
    """已交付套别与待制作套共用同一份设计与来源。"""
    return CharacterLookRead(
        id=look.id, character_id=look.character_id, name=look.name, preferred=look.preferred, images=[], derived_from=look.derived_from,
        references=look.references or [], description=look.description, hair_makeup=look.hair_makeup,
        costume=look.costume, props=look.props, requirements=look.requirements,
    )


async def list_looks(db: TenantAsyncSession, character_id: str) -> list[CharacterLookRead]:
    """沿角色父链核权，档案成员始终不参与套内选择。"""
    await require_character(db, character_id, write=False)
    rows = await db.execute(select(CharacterLook, CharacterLookImage)
        .join(CharacterLookImage, CharacterLookImage.look_id == CharacterLook.id)
        .join(FileItem, FileItem.id == CharacterLookImage.file_id)
        .where(CharacterLook.character_id == character_id, FileItem.type == "image",
               FileItem.deleted_at.is_(None), FileItem.delete_requested_at.is_(None))
        .order_by(CharacterLook.id, CharacterLookImage.id))
    result = {}
    for look, image in rows:
        if look.id not in result:
            result[look.id] = read_look(look)
        result[look.id].images.append(LookImageRead.model_validate(image))
    return list(result.values())


async def set_preferred_look(db: TenantAsyncSession, character_id: str, choice) -> bool:
    """与移除和调整主图共用角色锁，常用造型仅影响列表展示。"""
    await require_character(db, character_id, write=True)
    current = await db.scalar(select(CharacterLook).where(
        CharacterLook.character_id == character_id, CharacterLook.preferred.is_(True)).with_for_update())
    if (current.id if current else None) != choice.expected_look_id:
        raise HTTPException(409, "常用造型已变化，请重新核对")
    if current:
        current.preferred = False
    if choice.look_id is not None:
        target = await db.get(CharacterLook, choice.look_id, with_for_update=True)
        if not target or target.id != choice.look_id or target.character_id != character_id:
            raise HTTPException(404, "定妆照不存在")
        primary = await db.scalar(select(CharacterLookImage).where(
            CharacterLookImage.look_id == target.id, CharacterLookImage.is_primary.is_(True)))
        if not primary:
            raise HTTPException(409, "造型暂无主图")
        await require_look_file(db, primary.file_id)
        target.preferred = True
    await db.flush()
    return True


async def validated_upload(file: UploadFile) -> tuple[UploadFile, bytes]:
    """核验上传内容，以实际格式设置后缀和媒体类型。"""
    data = await file.read(MAX_IMAGE_BYTES + 1)
    if len(data) > MAX_IMAGE_BYTES:
        raise HTTPException(413, "图片不能超过 20 MB")
    suffix, media_type = await to_thread.run_sync(image_format, data)
    await file.seek(0)
    file.filename = f"{Path(file.filename or 'look').stem}.{suffix}"
    file = UploadFile(file.file, filename=file.filename, size=len(data), headers=Headers({"content-type": media_type}))
    return file, data


async def create_look(db: TenantAsyncSession, character_id: str, request_id: str, name: str,
                      angle: LookViewAngle, file: UploadFile) -> CharacterLookRead:
    """锁住角色后写入所属套别、首图和使用记录。"""
    name = name.strip()
    if not name:
        raise HTTPException(422, "请输入套名")
    await require_character(db, character_id, write=False)
    file, data = await validated_upload(file)
    fingerprint = sha256(f"{name}\0{angle}\0".encode() + data).hexdigest()
    role = await require_character(db, character_id, write=True)
    _, replay = await claim_person_request(db, request_id, "upload_look", character_id, fingerprint)
    existing = await db.scalar(select(CharacterLook).where(
        CharacterLook.character_id == role.id, CharacterLook.request_id == request_id))
    if replay and not existing:
        raise HTTPException(409, "原套已不可用，请重新核对")
    if existing:
        if existing.fingerprint == fingerprint:
            for saved in await list_looks(db, role.id):
                if saved.id == existing.id:
                    return saved
        raise HTTPException(409, "建套请求内容已变更或原套已不可用，请重新核对")
    look = CharacterLook(id=str(uuid4()), character_id=role.id, name=name, request_id=request_id, fingerprint=fingerprint)
    db.add(look)
    await db.flush()
    image_id = str(uuid4())
    item = await upload_file(db, file=file, project_id=role.project_id,
                             usage_kind="character_look", source_ref=image_id)
    image = CharacterLookImage(id=image_id, look_id=look.id, file_id=item.id, view_angle=angle,
                               source="upload", is_primary=True, is_view_default=angle != "UNKNOWN")
    db.add(image)
    await db.flush()
    return CharacterLookRead(id=look.id, character_id=role.id, name=name, images=[LookImageRead.model_validate(image)])


async def update_look(db: TenantAsyncSession, character_id: str, look_id: str,
                      patch: CharacterLookPatch) -> CharacterLookRead:
    """按原角色和套别锁定目标，保留未提交的说明、图片和建套依据。"""
    role = await require_character(db, character_id, write=True)
    look = await db.scalar(select(CharacterLook).where(
        CharacterLook.character_id == character_id, CharacterLook.id == look_id,
    ).with_for_update())
    if look is None or look.id != look_id:
        raise HTTPException(404, "定妆照不存在")
    changes = patch.model_dump(exclude_unset=True, mode="json", exclude={"expected"})
    expected = patch.expected.model_fields_set
    if expected != changes.keys():
        raise HTTPException(422, "请核对定妆照修改项")
    # 衍生套保存的参考可能省略空来源字段，按公开模型比较，避免把补齐的 null 当作更改。
    current = {key: getattr(look, key) for key in expected}
    if "references" in current:
        current["references"] = current["references"] or []
    if LookEditValues.model_validate(current) != patch.expected:
        raise HTTPException(409, "定妆照已变化，请核对后重试。")
    if "references" in changes:
        await validate_look_references(db, role.project_id, changes["references"])
    for field, value in changes.items():
        setattr(look, field, value or None)
    await db.flush()
    for saved in await list_looks(db, character_id):
        if saved.id == look_id:
            return saved
    raise HTTPException(409, "定妆照已不可用")


async def validate_look_references(db, project_id, references):
    """长期造型依据除归属和成员关系外，还须核实原件。"""
    await validate_resource_references(db, "character", project_id, references, saving=True,
                                       missing_image="参考图片已失效，请移除或重新选择")
    for file_id in sorted({ref["file_id"] for ref in references}):
        await require_look_file(db, file_id)


async def require_look_file(db: TenantAsyncSession, file_id: str) -> None:
    """在文件行锁内核对实际存储，避免改选或移除不可核实的成员。"""
    item = await require_available_file(db, file_id=file_id, expected_type="image")
    await verify_image_storage(db.access.storage, item)


async def verify_image_storage(storage, item, label="图片"):
    """按已核实文件登记的不可变存储键及大小检查原件。"""
    try:
        info = await storage.get_file_info(key=item.storage_key)
    except StorageFailure as exc:
        raise HTTPException(409, f"{label}不可用，请重新核对") from exc
    if not info.size or info.size != item.size_bytes:
        raise HTTPException(409, f"{label}不完整，请重新核对")


async def select_look_image(db: TenantAsyncSession, character_id: str, look_id: str,
                            image_id: str, choice: str, expected: LookImageSelection) -> CharacterLookRead:
    """与追加共用角色写锁，按成员实际归属及视角仅修改一组选择。"""
    await require_character(db, character_id, write=True)
    images = (await db.scalars(select(CharacterLookImage)
        .join(CharacterLook, CharacterLook.id == CharacterLookImage.look_id)
        .where(CharacterLook.character_id == character_id, CharacterLook.id == look_id)
        .with_for_update())).all()
    target = next((img for img in images if img.id == image_id and img.look_id == look_id), None)
    if not target:
        raise HTTPException(404, "定妆照图片不存在")
    if choice == "view-default" and target.view_angle == "UNKNOWN":
        raise HTTPException(409, "请先确定图片角度")
    current = next((img.id for img in images if (
        img.is_primary if choice == "primary" else img.view_angle == target.view_angle and img.is_view_default
    )), None)
    if target.view_angle != expected.expected_angle or current != expected.expected_image_id:
        raise HTTPException(409, "图片视角或原选择已变化，请重新核对")
    await require_look_file(db, target.file_id)
    for image in images:
        if choice == "primary":
            image.is_primary = image.id == image_id
        elif image.view_angle == target.view_angle:
            image.is_view_default = image.id == image_id
    await db.flush()
    for saved in await list_looks(db, character_id):
        if saved.id == look_id:
            return saved
    raise HTTPException(409, "定妆照已不可用")


async def _locked_member(db, character_id, look_id, image_id):
    character = await require_character(db, character_id, write=True)
    image = await db.scalar(select(CharacterLookImage)
        .join(CharacterLook, CharacterLookImage.look_id == CharacterLook.id)
        .join(FileItem, FileItem.id == CharacterLookImage.file_id)
        .where(CharacterLook.character_id == character.id, CharacterLook.id == look_id,
               CharacterLookImage.id == image_id, FileItem.type == "image",
               FileItem.deleted_at.is_(None), FileItem.delete_requested_at.is_(None))
        .with_for_update())
    if image is None or image.id != image_id or image.look_id != look_id:
        raise HTTPException(404, "定妆照图片不存在")
    return character, image


async def record_look_actor(db: TenantAsyncSession, character_id: str, look_id: str,
                            image_id: str, actor_id: str) -> LookImageRead:
    """逐图补记实际演员，同一请求重放保留当时姓名，不修改角色选角。"""
    character, image = await _locked_member(db, character_id, look_id, image_id)
    snapshot = await look_actor_snapshot(db, character, actor_id)
    await require_asset_scope(db, character.project_id, "update")
    if image.actual_actor is None:
        image.actual_actor = snapshot
        await db.flush()
    elif image.actual_actor["id"] != actor_id:
        raise HTTPException(409, "此图片已记录实际演员，请重新核对")
    return LookImageRead.model_validate(image)


async def look_actor_snapshot(db, character, actor_id):
    """仅快照明确选择的本项目演员，不从参考图或当前选角推断。"""
    actor = await db.get(Actor, actor_id, with_for_update=True, populate_existing=True)
    if actor is None or actor.project_id != character.project_id or actor.id != actor_id:
        raise HTTPException(422, "请选择有效的本项目演员")
    return {"id": actor.id, "name": actor.name, "origin": actor.origin}


async def casting_differences(db: TenantAsyncSession, character_id: str) -> list[CastingDifference]:
    """比较具体成员的固定人选与角色当前选角，未知来源无需核对。"""
    role = await require_character(db, character_id, write=False)
    if not role.default_actor_id:
        return []
    actor = await db.get(Actor, role.default_actor_id)
    if not actor or actor.project_id != role.project_id or actor.id != role.default_actor_id:
        return []
    images = await db.scalars(select(CharacterLookImage)
        .join(CharacterLook, CharacterLookImage.look_id == CharacterLook.id)
        .join(FileItem, FileItem.id == CharacterLookImage.file_id)
        .where(CharacterLook.character_id == role.id, FileItem.type == "image",
               FileItem.deleted_at.is_(None), FileItem.delete_requested_at.is_(None))
        .order_by(CharacterLookImage.id))
    return [
        CastingDifference(image_id=image.id, actor_id=actor.id, actor_name=actor.name,
                          retained=actor.id in (image.retained_actor_ids or []))
        for image in images if image.actual_actor and image.actual_actor["id"] != actor.id
    ]


async def retain_look_image(db: TenantAsyncSession, character_id: str, look_id: str,
                            image_id: str, actor_id: str) -> CastingDifference:
    """锁定当前选角与固定图片，不将旧页面的确认套用到另一人选。"""
    role, image = await _locked_member(db, character_id, look_id, image_id)
    if role.default_actor_id != actor_id or not image.actual_actor or image.actual_actor["id"] == actor_id:
        raise HTTPException(409, "选角差异已变化，请重新核对")
    actor = await look_actor_snapshot(db, role, actor_id)
    await require_asset_scope(db, role.project_id, "update")
    retained = image.retained_actor_ids or []
    if actor_id not in retained:
        image.retained_actor_ids = [*retained, actor_id]
        await db.flush()
    return CastingDifference(image_id=image_id, actor_id=actor_id, actor_name=actor["name"], retained=True)

"""项目资产沿真实父链授权，资产库对成员开放读取。"""

from fastapi import HTTPException

from app.core.identity import IdentityUnavailable, InvalidMembership, MissingIdentity, UnknownUser
from app.core.permissions import Action, PermissionResource, PermissionUnavailable
from app.core.tenant_access import TenantAsyncSession
from app.services.studio.project_access import require_project


async def verify_actor_member(db: TenantAsyncSession) -> None:
    """演员复用等候文件或行锁后，按最初的用户和租户重核成员身份及库管理资格。"""
    try:
        await db.access.verify_member()
    except IdentityUnavailable as exc:
        raise HTTPException(503, "暂时无法核实身份") from exc
    except (InvalidMembership, MissingIdentity, UnknownUser) as exc:
        raise HTTPException(403, "当前成员资格无效") from exc


async def require_asset_scope(db: TenantAsyncSession, project_id: str | None, action: Action) -> None:
    """现有对象必须传持久化项目；新建时按目标项目或共享库判断。"""
    if project_id is not None:
        await require_project(db, project_id, action)
    elif action != "read" and not db.access.principal.membership.is_tenant_admin:
        raise HTTPException(403, "仅租户管理员可管理库资源")


async def require_library_candidate(db: TenantAsyncSession, tenant_id: str, action: Action) -> None:
    """库创建与外发分别核权，不借用项目创建资格或某个项目的操作权。"""
    access = db.access
    if tenant_id != access.principal.membership.tenant_id:
        raise HTTPException(404, "Task not found")
    if action == "read":
        return
    await require_asset_scope(db, None, "create")
    if access.policy is None:
        raise PermissionUnavailable
    resource = PermissionResource(kind="asset_library", tenant_id=tenant_id)
    for operation in (("create", "execute") if action == "execute" else (action,)):
        if not await access.policy.allows(access.principal, operation, resource):
            raise HTTPException(403, "无权生成资产库候选")


async def require_portrait_access(db: TenantAsyncSession, project_id: str | None) -> None:
    """补图要求原范围更新和执行资格，库内沿用租户管理及资产库策略。"""
    await require_asset_scope(db, project_id, "update")
    if project_id is None:
        await require_library_candidate(db, db.access.principal.membership.tenant_id, "execute")


async def require_asset_image(db: TenantAsyncSession, project_id: str | None, file_id: str):
    """裸编号只接受独立图片、库来源或目标项目自身的图片。文件可下载不等于能公开。"""
    from sqlalchemy import or_, select
    from app.models.studio import FileUsage
    from app.models.task import Task, TaskOutput
    from app.services.studio.entity_specs import entity_spec
    from app.services.studio.file_scope import private_library_candidate, project_private_file_ids
    from app.services.studio.files import require_available_file

    file = await require_available_file(db, file_id=file_id, expected_type="image")
    if project_id is not None and await private_library_candidate(db, file.id):
        raise HTTPException(403, "库候选尚未采用")
    if not await project_private_file_ids(db, [file.id]):
        return file
    if project_id is not None:
        if await db.scalar(select(FileUsage.id).where(
                FileUsage.file_id == file.id, FileUsage.project_id == project_id).limit(1)):
            return file
        if await db.scalar(select(TaskOutput.file_id).join(Task, Task.id == TaskOutput.task_id).where(
                TaskOutput.file_id == file.id, Task.project_id == project_id, Task.target_removed.is_(False)).limit(1)):
            return file
        for kind in ("actor", "character", "scene", "prop", "costume"):
            spec = entity_spec(kind)
            if await db.scalar(select(spec.image_model.id).join(
                    spec.model, spec.model.id == getattr(spec.image_model, spec.id_field)).where(
                    spec.image_model.file_id == file.id,
                    or_(spec.model.project_id.is_(None), spec.model.project_id == project_id)).limit(1)):
                return file
    raise HTTPException(403, "不能直接使用其他项目的专属图片")


async def require_candidate_reference(db: TenantAsyncSession, project_id: str | None, file_id: str):
    """受理与取材均按原范围核实原件，管理读取资格不能代替私有库候选的发起人。"""
    from sqlalchemy import select
    from app.models.task import Task, TaskOutput
    from app.services.studio.file_scope import private_library_candidate
    file = await require_asset_image(db, project_id, file_id)
    if file.id != file_id:
        raise HTTPException(422, "请重新选择参考图")
    if project_id is None and await private_library_candidate(db, file.id):
        owner = await db.scalar(select(Task.initiator_user_id).join(TaskOutput, TaskOutput.task_id == Task.id).where(
            TaskOutput.file_id == file.id, Task.project_id.is_(None),
            Task.target_type.in_(("library_appearance_candidate", "actor_portrait"))).limit(1))
        if not owner or owner != db.access.principal.user.user_id:
            raise HTTPException(403, "请重新选择参考图")
    return file

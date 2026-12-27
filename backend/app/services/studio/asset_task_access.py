"""按任务保存的槽位、父资产及原项目共同核实资产任务，不依赖导航。"""

from hashlib import sha256
import json

from fastapi import HTTPException
from sqlalchemy import select

from app.core.permissions import Action
from app.core.tenant_access import TenantAsyncSession
from app.models.character_looks import CharacterLook, CharacterLookImage
from app.models.task import Task
from app.services.studio.asset_access import require_asset_scope, require_library_candidate
from app.services.studio.entity_specs import entity_spec

ANALYSIS_TARGETS = {
    "character_portrait_analysis": "actor", "scene_info_analysis": "scene",
    "prop_info_analysis": "prop", "costume_info_analysis": "costume",
}
SLOT_TARGETS = {f"{kind}_image_slot": kind for kind in (*ANALYSIS_TARGETS.values(), "character")}


ASSET_IMAGE_TARGETS = frozenset({*SLOT_TARGETS, "character_look_image_slot"})
ASSET_TASK_TARGETS = ASSET_IMAGE_TARGETS.union(ANALYSIS_TARGETS)


async def _look_parent(db, row):
    """准备中的首图不需要现有成员，移除最后一张图不能恢复旧套。"""
    if not row.project_id or not row.target_id:
        return None
    look = await db.get(CharacterLook, row.target_id)
    if not look or look.id != row.target_id or look.character_id != row.parent:
        return None
    if not look.awaiting_first_image and not await db.scalar(select(CharacterLookImage.id).where(
            CharacterLookImage.look_id == look.id).limit(1)):
        return None
    return row.parent


async def _asset_for_task(db, row):
    """目标晚于旧任务、槽位已换父级或类型不一致时不转移原任务。"""
    if row.target_type == "character_look_image_slot":
        spec, parent = entity_spec("character"), await _look_parent(db, row)
    elif row.target_type in SLOT_TARGETS:
        kind = SLOT_TARGETS[row.target_type]
        spec = entity_spec(kind)
        try:
            slot_id = int(row.target_id)
        except (TypeError, ValueError):
            slot_id = 0
        if not 0 < slot_id <= 2147483647:
            return None
        slot = await db.get(spec.image_model, slot_id)
        parent = row.parent
        if slot is None or getattr(slot, spec.id_field) != parent or slot.created_at > row.created_at:
            return None
    else:
        kind = ANALYSIS_TARGETS[row.target_type]
        spec = entity_spec(kind)
        prefix, _, parent = (row.target_id or "").partition(":")
        if prefix != f"{kind}_image":
            return None
    asset = await db.get(spec.model, parent) if parent else None
    if asset is None or asset.id != parent or asset.created_at > row.created_at:
        return None
    if row.project_id != asset.project_id and not (row.is_legacy and row.project_id is None):
        return None
    return asset


async def verified_task_project(db: TenantAsyncSession, task_id: str, project_id: str | None,
                                action: Action) -> str | None:
    """旧记录可缺导航项目。无可靠目标时只允许本租户管理员查看旧记录。"""
    row = (await db.execute(select(
        Task.target_type, Task.target_id, Task.project_id, Task.created_at, Task.is_legacy, Task.target_removed,
        Task.input_snapshot["target_parent_id"].as_string().label("parent"),
    ).where(Task.id == task_id))).one_or_none()
    if row is None or row.project_id != project_id:
        raise HTTPException(404, "Task not found")
    if row.target_removed:
        raise HTTPException(404 if action == "read" else 409, "任务原目标已删除")
    if row.target_type in {"library_appearance_candidate", "library_appearance_text"}:
        if project_id is not None:
            raise HTTPException(404, "Task not found")
        await require_library_candidate(db, row.target_id, action)
        return None
    if row.target_type in {"appearance_candidate", "appearance_text"}:
        if not project_id or row.target_id != project_id:
            raise HTTPException(404, "Task not found")
        await require_asset_scope(db, project_id, "create" if action == "execute" else "read")
        return project_id
    if row.target_type == "experiment_session":
        from app.services.studio.experiment_access import require_experiment
        if action == "cancel":
            # 取消可能等待任务锁，原请求身份在取得锁后须仍有效。
            from app.services.chat.lab_access import verify_member
            await verify_member(db.access)
        session = await require_experiment(db, row.target_id)
        if session.created_at > row.created_at:
            raise HTTPException(404, "Task not found")
        return project_id
    if row.target_type == "actor_portrait":
        # 原演员消失后仍按原范围核实取回、归档权限。发送和写入各自检查演员。
        from app.services.studio.asset_access import require_portrait_access
        if action == "execute":
            await require_portrait_access(db, project_id)
        elif project_id is None:
            await require_library_candidate(db, db.access.principal.membership.tenant_id, action)
    if row.target_type not in ASSET_TASK_TARGETS:
        return project_id
    asset = await _asset_for_task(db, row)
    if asset is None:
        if action == "read" and row.is_legacy and db.access.principal.membership.is_tenant_admin:
            return None
        if action == "read":
            raise HTTPException(404, "Task not found")
        raise HTTPException(409, "任务原资产无法确认")
    if asset.project_id is None:
        await require_asset_scope(db, None, action)
    return asset.project_id


def analysis_basis(asset) -> str:
    """秒级更新时间不能单独区分同秒编辑。只存摘要，不复制档案到模型输入。"""
    fields = [asset.name, asset.supplementary_info, *(getattr(asset, key) for key, _ in asset.description_fields)]
    return sha256(json.dumps([asset.updated_at.isoformat(), *fields]).encode()).hexdigest()


async def mark_changed_analysis(db, tasks, results):
    """保留已结算的建议和用量，缺少可核对依据的旧建议也只供查看。"""
    for task in tasks:
        if task.target_type not in ANALYSIS_TARGETS or task.status != "succeeded":
            continue
        asset = await _asset_for_task(db, task)
        if asset is None or task.analysis_basis != analysis_basis(asset):
            results[task.id].metadata = {**(task.public_metadata or {}), "asset_changed": True}

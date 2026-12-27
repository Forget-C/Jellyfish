"""只提交合成项目核实过原件、归属和使用的单个非主图。数据库权限和执行批准由维护方单独提供。"""
import json
import os
from datetime import datetime
from pathlib import Path

import httpx
from sqlalchemy import select

from app.models import Chapter, CharacterImage
from app.models.generation_canvas import GenerationCanvas
from app.scripts.character_recovery import digest


def _check_access(plan, operator):
    """核对主体，另从文件服务核对项目删除权限及全量使用，受限视图不能放行。"""
    scope = plan["scope"]
    project = scope["project_id"]
    keep = plan["keep"]
    try:
        with httpx.Client(base_url=f"http://127.0.0.1:{scope['api_port']}", trust_env=False) as client:
            user = client.get("/api/v1/users/me").raise_for_status().json()["data"]
            detail = client.get("/api/v1/studio/files/" + keep["file_id"]).raise_for_status().json()["data"]
    except httpx.HTTPError as error:
        raise ValueError from error
    if (user["user_id"] != operator or user["tenant_id"] != scope["tenant_id"]
            or detail["id"] != keep["file_id"] or sorted(detail["projects"]) != keep["project_ids"]
            or project not in detail["removal_project_ids"]):
        raise ValueError
    locations = detail["asset_locations"]
    expected = 1 + len(keep["fixed_references"])
    if (detail["usage_count"] != expected or len(locations) != expected
            or sorted(detail["task_locations"], key=lambda task: task["task_id"]) != keep["task_locations"]):
        raise ValueError
    if not any(item["asset_id"] == plan["remove"]["character_id"]
               and item["image_id"] == plan["remove"]["member_id"] for item in locations):
        raise ValueError
    if keep["fixed_references"]:
        ref, = keep["fixed_references"]
        if not ref["look_id"] or not any(item["look_id"] == ref["look_id"]
                                         and item["source_image_id"] is None for item in locations):
            raise ValueError


def _backup(plan, row):
    """独占创建私有备份，落盘并读回核对。出现中断时文件存在不表示事务已提交。"""
    path = Path(os.environ["JELLYFISH_RELEASE_BACKUP"])
    if not path.is_absolute():
        raise ValueError
    with os.fdopen(os.open(path, os.O_RDWR | os.O_CREAT | os.O_EXCL, 0o600), "w+") as stream:
        json.dump({"plan": plan, "row": row}, stream, default=str)
        stream.flush()
        os.fsync(stream.fileno())
        stream.seek(0)
        saved = json.load(stream)
        if saved["plan"] != plan or digest(saved["row"]) != plan["recovery"]["row_sha256"]:
            raise ValueError
    directory = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(directory)
    finally:
        os.close(directory)
    restored = saved["row"]
    for key in ("created_at", "updated_at"):
        restored[key] = datetime.fromisoformat(restored[key])
    return restored


async def release(connection, plan, row, request):
    """重新批准同一演练对象，保留完整行后仅解除这一处。其他消费场景另行核实。"""
    operator = request["operator"]
    if (not operator or request["plan"] != plan
            or request["rehearsal"] != {"restored_member": row["id"], "rolled_back": True, "digest": plan["digest"]}
            or os.environ["JELLYFISH_RELEASE_APPROVAL"] != f"release:{operator}:{plan['digest']}"):
        raise ValueError
    project = plan["scope"]["project_id"]
    for model in (Chapter, GenerationCanvas):
        if await connection.scalar(select(model.id).where(model.project_id == project).limit(1)) is not None:
            raise ValueError
    _check_access(plan, operator)
    saved = _backup(plan, row)
    table = CharacterImage.__table__
    removed = await connection.execute(table.delete().where(table.c.id == row["id"]))
    if removed.rowcount != 1:
        raise ValueError
    # 仅从落盘副本重建并逐列比对，回退试插。保留删除，提交前再核对在线权限。
    trial = await connection.begin_nested()
    await connection.execute(table.insert().values(**saved))
    restored = (await connection.execute(select(table).where(table.c.id == row["id"]))).mappings().one()
    if dict(restored) != row:
        raise ValueError
    await trial.rollback()
    _check_access(plan, operator)
    await connection.commit()
    return {"removed_member": row["id"], "digest": plan["digest"]}

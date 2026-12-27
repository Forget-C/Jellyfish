"""只提交合成项目核实过的单个非主图或无依赖空槽。数据库权限和执行批准由维护方单独提供。"""
import json
import os
from datetime import datetime
from pathlib import Path

import httpx
from sqlalchemy import select

from app.models import Chapter, CharacterImage
from app.models.generation_canvas import GenerationCanvas
from app.scripts.character_recovery import digest, scope


def _check_access(plan, operator, restoring=False):
    """核对主体，另从文件服务核对项目删除权限及全量使用，受限视图不能放行。"""
    scope = plan["scope"]
    project = scope["project_id"]
    keep = plan["keep"]
    file_id = keep["file_id"] or keep["permission_file_id"]
    try:
        with httpx.Client(base_url=f"http://127.0.0.1:{scope['api_port']}", trust_env=False) as client:
            user = client.get("/api/v1/users/me").raise_for_status().json()["data"]
            detail = client.get("/api/v1/studio/files/" + file_id).raise_for_status().json()["data"]
    except httpx.HTTPError as error:
        raise ValueError from error
    if (user["user_id"] != operator or user["tenant_id"] != scope["tenant_id"]
            or detail["id"] != file_id or sorted(detail["projects"]) != keep["project_ids"]
            or project not in detail["removal_project_ids"]):
        raise ValueError
    if keep["file_id"] is None:
        return
    if sorted(detail["task_locations"], key=lambda task: task["task_id"]) != keep["task_locations"]:
        raise ValueError
    _check_locations(plan, detail, restoring)


def _check_locations(plan, detail, restoring):
    """逐一匹配并消耗位置，隐藏、未知或重复的位置都不能靠总数一致放行。"""
    keep = plan["keep"]
    project = plan["scope"]["project_id"]
    locations = list(detail["asset_locations"])
    if detail["usage_count"] != len(locations):
        raise ValueError
    expected = [{"kind": "character", "asset_id": plan["remove"]["character_id"],
                 "image_id": plan["remove"]["member_id"]}, *keep["shared_locations"]]
    if restoring:
        expected.pop(0)
    for ref in keep["fixed_references"]:
        if not ref["look_id"]:
            raise ValueError
        expected.append({"kind": "character", "asset_id": ref["character_id"], "look_id": ref["look_id"],
                         "look_image_id": None, "source_image_id": None})
    for position in expected:
        match = next((item for item in locations if item["project_id"] == project
                      and all(item[key] == value for key, value in position.items())), None)
        if not match:
            raise ValueError
        locations.remove(match)
    if locations:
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
    await _check_project(connection, plan)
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


async def _check_project(connection, plan):
    project = plan["scope"]["project_id"]
    for model in (Chapter, GenerationCanvas):
        if await connection.scalar(select(model.id).where(model.project_id == project).limit(1)) is not None:
            raise ValueError


async def prepare_restore(connection, args, request):
    """仅试插已核准的备份行。重建完整清单并通过在线核权之前禁止提交。"""
    plan = request["plan"]
    operator = request["operator"]
    approval = os.environ.get("JELLYFISH_RESTORE_APPROVAL")
    if (not operator or approval != f"restore:{operator}:{plan['digest']}"
            or digest({key: value for key, value in plan.items() if key != "digest"}) != plan["digest"]):
        raise ValueError
    if (plan["scope"] != await scope(connection, args)
            or plan["remove"]["member_id"] != args.member_id
            or request["rehearsal"] != {"restored_member": args.member_id, "rolled_back": True,
                                        "digest": plan["digest"]}):
        raise ValueError
    path = Path(os.environ["JELLYFISH_RELEASE_BACKUP"])
    if not path.is_absolute() or not path.is_file() or path.stat().st_mode & 0o077:
        raise ValueError
    saved = json.loads(path.read_text(encoding="utf-8"))
    if saved["plan"] != plan or digest(saved["row"]) != plan["recovery"]["row_sha256"]:
        raise ValueError
    row = saved["row"]
    for key in ("created_at", "updated_at"):
        row[key] = datetime.fromisoformat(row[key])
    await connection.execute(CharacterImage.__table__.insert().values(**row))


async def restore(connection, plan, request):
    """试插后必须复原事前清单、文件与保留内容。在线服务此时应仍看不到解除的成员。"""
    if plan != request["plan"]:
        raise ValueError
    await _check_project(connection, plan)
    _check_access(plan, request["operator"], restoring=True)
    await connection.commit()
    return {"restored_member": plan["remove"]["member_id"], "digest": plan["digest"]}

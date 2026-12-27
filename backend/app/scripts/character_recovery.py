"""在专用合成 MySQL 内按完整行演练恢复。事务永不提交，演练批准不能授权正式解除。"""
import hashlib
import json
import os

from sqlalchemy import select, text

from app.models import Character, CharacterImage, CharacterLook
from app.models.character_looks import BorrowedLookImage
from app.models.task import Task, TaskInput
from app.scripts.character_originals import verify


def digest(value):
    """计划包含恢复依据摘要，避免输出提示词覆盖等私有行内容。"""
    return hashlib.sha256(json.dumps(value, sort_keys=True, default=str).encode()).hexdigest()


async def scope(connection, args):
    """固定到本机实例、库、唯一迁移版本和提供原件的本机服务。"""
    database, server = (await connection.execute(text("SELECT DATABASE(), @@server_uuid"))).one()
    revisions = (await connection.execute(text("SELECT version_num FROM alembic_version"))).scalars().all()
    url = connection.engine.url
    if database != url.database or revisions != ["c08023000001"] or not server:
        raise ValueError
    return {"database": database, "server": server, "db_port": url.port, "revision": revisions[0],
            "api_port": args.api_port, "tenant_id": args.tenant_id, "project_id": args.project_id}


async def retained_digest(connection, member):
    """只读清单只列人工字段名。另绑定固定参考所在角色和套别内容，防止两次非空编辑沿用旧批准。"""
    references = member["fixed_references"]
    roles = {member["character_id"], *(item["character_id"] for item in references)}
    looks = {item["look_id"] for item in references if item["look_id"]}
    rows = []
    for model, ids in ((Character, roles), (CharacterLook, looks)):
        statement = select(model.__table__).where(model.id.in_(ids)).order_by(model.id)
        rows.extend(dict(row) for row in (await connection.execute(statement)).mappings())
    return digest(rows)


async def _shared_locations(connection, report, file_id):
    """只计入项目内实际成员与借图。来源快照、独立副本不占用原件。"""
    people = report["people"]
    actors = {row["id"] for row in people["actors"] if row["project_id"] == report["project_id"]}
    locations = [{"kind": "actor", "asset_id": photo["actor_id"], "image_id": photo["id"]}
                 for photo in people["photos"] if photo["file_id"] == file_id and photo["actor_id"] in actors]
    owners = {row["id"]: row["character_id"] for row in people["looks"]}
    images = {row["id"]: row["look_id"] for row in people["images"] if row["file_id"] == file_id}
    for image, look in images.items():
        locations.append({"kind": "character", "asset_id": owners[look], "look_id": look,
                          "look_image_id": image, "borrowed": False})
    borrow = BorrowedLookImage
    query = select(borrow.character_id, borrow.image_id).join(Character).where(
        Character.project_id == report["project_id"], borrow.file_id == file_id
    ).order_by(borrow.character_id, borrow.image_id)
    for role, image in await connection.execute(query):
        locations.append({"kind": "character", "asset_id": role, "look_id": images[image],
                          "look_image_id": image, "borrowed": True})
    return locations


async def _retained_uses(connection, report, member):
    """只接受已独立登记的项目。仅放行本项目已取消的候选输入，不放宽旧目标或其他任务。"""
    file_id = member["file_id"]
    record = report["files"][file_id]
    projects = record["project_ids"]
    if projects != record["ordinary_project_ids"] or report["project_id"] not in projects:
        raise ValueError
    history = []
    query = select(Task.id, Task.target_type, Task.status, Task.tenant_id).where(
        Task.project_id == report["project_id"]).order_by(Task.id)
    for row in await connection.execute(query):
        if (row.tenant_id != report["tenant_id"] or row.target_type != "appearance_candidate"
                or row.status != "cancelled"):
            raise ValueError
        if await connection.scalar(select(TaskInput.task_id).where(
                TaskInput.task_id == row.id, TaskInput.file_id == file_id).limit(1)):
            history.append({"task_id": row.id, "role": "input", "state": "history"})
    return {"project_ids": projects, "task_locations": history,
            "shared_locations": await _shared_locations(connection, report, file_id)}


def _permission_file(report, request):
    """空槽没有原件。另选同项目已核实的文件，仅读取当前项目删除权限，不建立关联。"""
    key = request["permission_file_id"]
    record = report["files"][key]
    if (report["project_id"] not in record["ordinary_project_ids"]
            or record["original"].get("sha256") != request["hashes"][key] or "error" in record["original"]):
        raise ValueError
    return {"permission_file_id": key, "project_ids": record["project_ids"]}


async def recovery_plan(connection, args, report, request):
    """只处理单个无依赖空槽或已核实的非主图。最新清单与事前清单必须一致。"""
    if report != request["inventory"]:
        raise ValueError
    target = await scope(connection, args)
    if args.action in ("rehearse", "release") and request["plan"]["scope"] != target:
        raise ValueError
    verify(report, request, args.api_port)
    member = next((row for row in report["members"] if row["member_id"] == args.member_id), None)
    if (not member or member["decision"] != "candidate" or member["is_primary"]
            or (not member["empty"] and "error" in member["original"])):
        raise ValueError
    table = CharacterImage.__table__
    statement = select(table).where(table.c.id == args.member_id, table.c.character_id == member["character_id"],
                                    table.c.file_id == member["file_id"])
    if args.action in ("rehearse", "release"):
        statement = statement.with_for_update()
    row = dict((await connection.execute(statement)).mappings().one())
    plan = {
        "scope": target,
        "remove": {key: member[key] for key in ("character_id", "member_id", "view_angle", "is_view_default")},
        "keep": {key: member[key] for key in ("file_id", "fixed_references")},
        "loss": "仅在事务内移除这一旧成员及其角度默认关系，原件与固定参考不变",
        "recovery": {"row_sha256": digest(row), "method": "原位按完整行恢复并比对，随后回滚整个事务"},
        "inventory_sha256": digest(report),
        "retained_sha256": await retained_digest(connection, member),
    }
    if member["empty"]:
        plan["loss"] = "仅移除这个无图空槽，不改动文件和其他成员"
        plan["keep"].update(_permission_file(report, request))
    else:
        plan["keep"]["original"] = member["original"]
        plan["keep"].update(await _retained_uses(connection, report, member))
    plan["digest"] = digest(plan)
    return plan, row


async def rehearse(connection, plan, row, request):
    """逐项重算后比对独立确认值，恢复过程与最终回滚分开验证。"""
    if request["plan"] != plan or os.environ.get("JELLYFISH_REHEARSAL_APPROVAL") != plan["digest"]:
        raise ValueError
    table = CharacterImage.__table__
    match = table.c.id == row["id"]
    removed = await connection.execute(table.delete().where(match))
    if removed.rowcount != 1:
        raise ValueError
    await connection.execute(table.insert().values(**row))
    restored = (await connection.execute(select(table).where(match))).mappings().one()
    if dict(restored) != row:
        raise ValueError
    await connection.rollback()
    return {"restored_member": row["id"], "rolled_back": True, "digest": plan["digest"]}

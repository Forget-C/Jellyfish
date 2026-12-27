"""在专用合成 MySQL 内按完整行演练恢复。事务永不提交，演练批准不能授权正式解除。"""
import hashlib
import json
import os

from sqlalchemy import select, text

from app.models import Character, CharacterImage, CharacterLook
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


async def recovery_plan(connection, args, report, request):
    """只演练具备独立固定参考的单个非主图。最新清单与事前清单必须一致。"""
    if report != request["inventory"]:
        raise ValueError
    target = await scope(connection, args)
    if args.action in ("rehearse", "release") and request["plan"]["scope"] != target:
        raise ValueError
    verify(report, request, args.api_port)
    member = next((row for row in report["members"] if row["member_id"] == args.member_id), None)
    if (not member or member["decision"] != "candidate" or member["is_primary"]
            or not member["fixed_references"] or "error" in member["original"]):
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
        "keep": {key: member[key] for key in ("file_id", "original", "fixed_references")},
        "loss": "仅在事务内移除这一旧成员及其角度默认关系，原件与固定参考不变",
        "recovery": {"row_sha256": digest(row), "method": "原位按完整行恢复并比对，随后回滚整个事务"},
        "inventory_sha256": digest(report),
        "retained_sha256": await retained_digest(connection, member),
    }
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

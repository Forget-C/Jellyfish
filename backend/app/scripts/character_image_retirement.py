"""盘点合成项目旧图、核实原件、演练恢复或单独批准解除。候选项不代表获准执行。"""
import argparse
import asyncio
import json
import os
import re
import sys
from collections import Counter, defaultdict

from sqlalchemy import select, text
from sqlalchemy.engine import make_url
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import create_async_engine

from app.scripts.character_originals import original_records, verify
from app.scripts.character_recovery import recovery_plan, rehearse, scope
from app.scripts.character_release import prepare_restore, release, restore
from app.scripts.character_people import people_inventory
from app.config import settings
from app.models.task import Task
from app.models.directing import Sequence, StoryboardDraft
from app.models import Chapter, Character, CharacterImage, CharacterLook, FileItem, Project


def inventory_url():
    """禁止默认连接、应用同名库、远程库或通过连接参数改写目标。"""
    url = make_url(os.environ.get("JELLYFISH_CHARACTER_RETIREMENT_URL", ""))
    if (url.drivername != "mysql+aiomysql" or url.host != "127.0.0.1" or not url.port or url.query):
        raise ValueError
    if (not re.fullmatch(r"jellyfish_check_s05a5_[a-zA-Z0-9_]+", url.database or "")
            or url.database.casefold() == (make_url(settings.database_url).database or "").casefold()):
        raise ValueError
    return url


async def dynamic_references(connection, project_id):
    """场次选用按主图及角度默认解析，未交付章节草稿仍会复核原主图。"""
    scenes, drafts = defaultdict(list), defaultdict(list)
    query = select(Sequence.chapter_id, Sequence.id, Sequence.object_preparation).join(Chapter).where(
        Chapter.project_id == project_id).order_by(Sequence.id)
    for chapter, sequence, prepared in await connection.execute(query):
        for item in (prepared or {}).get("objects", []):
            if item["kind"] == "character" and item.get("asset_id"):
                scenes[item["asset_id"]].append({"chapter_id": chapter, "sequence_id": sequence, "object_id": item["id"]})
    query = select(StoryboardDraft.chapter_id, StoryboardDraft.id, StoryboardDraft.contexts,
                   StoryboardDraft.candidate_edits).join(Chapter).where(
        Chapter.project_id == project_id, StoryboardDraft.stage != "delivered").order_by(StoryboardDraft.id)
    for chapter, draft, contexts, edits in await connection.execute(query):
        for scene, context in (contexts or {}).items():
            for item in context.get("objects", []):
                if item["kind"] == "character" and item.get("asset_id"):
                    drafts[item["asset_id"]].append({"chapter_id": chapter, "draft_id": draft, "scene_id": scene,
                                                     "object_id": item["id"], "file_id": item.get("image_file_id")})
        for scene, batch in (edits or {}).items():
            for key, item in batch["items"].items():
                if item.get("reference_changed") and item.get("asset_id"):
                    drafts[item["asset_id"]].append({"chapter_id": chapter, "draft_id": draft, "scene_id": scene,
                                                     "candidate_id": key, "file_id": item.get("image_file_id")})
    return scenes, drafts


async def slot_tasks(connection, tenant_id, project_id, rows):
    """旧槽位编号全表唯一。缺少父链时只阻塞，不披露未核实任务。"""
    tasks = defaultdict(list)
    uncertain = set()
    owners = {str(row.member_id): row.character_id for row in rows}
    statement = select(
        Task.id, Task.target_id, Task.project_id, Task.tenant_id, Task.status, Task.stage, Task.error_code,
        Task.input_snapshot["target_parent_id"].as_string().label("parent"),
    ).where(Task.target_type == "character_image_slot", Task.target_removed.is_(False),
            Task.target_id.in_(owners.keys())).order_by(Task.id)
    for row in await connection.execute(statement):
        if row.tenant_id != tenant_id or row.project_id not in (None, project_id) or owners[row.target_id] != row.parent:
            uncertain.add(row.target_id)
            continue
        tasks[row.target_id].append({"id": row.id, "status": row.status,
                                     "stage": row.stage, "error_code": row.error_code})
    return tasks, uncertain


def _untouched(row):
    """只放行旧版默认创建且从未编辑、从未选作默认的空槽。"""
    return (row.width is None and row.height is None
            and row.version_id == 1 and not row.is_primary and not row.is_view_default
            and row.format == "png" and row.quality_level == "LOW" and row.view_angle == "FRONT")


async def inventory(connection, tenant_id, project_id):
    """在同一只读快照内逐位置区分独立文件参考和仍指向旧角色成员的参考。"""
    project = (await connection.execute(select(Project.tenant_id, Project.id).where(
        Project.id == project_id, Project.tenant_id == tenant_id))).first()
    if not project or tuple(project) != (tenant_id, project_id):
        raise ValueError

    positions = []
    fixed = defaultdict(list)
    dependencies = defaultdict(list)
    for statement in (
        select(Character.id, Character.references).where(Character.project_id == project_id).order_by(Character.id),
        select(CharacterLook.character_id, CharacterLook.references, CharacterLook.id).join(Character).where(
            Character.project_id == project_id).order_by(CharacterLook.id),
    ):
        for character_id, references, *look in await connection.execute(statement):
            for position, ref in enumerate(references or [], 1):
                location = {"character_id": character_id, "look_id": look[0] if look else None, "position": position}
                positions.append({**location, "file_id": ref.get("file_id"), "source_kind": ref.get("source_kind"),
                                  "source_id": ref.get("source_id"), "source_image_id": ref.get("source_image_id")})
                if ref.get("source_kind") == "character":
                    dependencies[ref.get("source_image_id")].append(location)
                elif ref.get("file_id"):
                    fixed[ref["file_id"]].append(location)

    statement = select(
        Character.id.label("character_id"), Character.default_actor_id.label("actor_id"),
        CharacterImage.id.label("member_id"), CharacterImage.view_angle, CharacterImage.is_primary,
        CharacterImage.prompt_overrides, CharacterImage.width, CharacterImage.height, CharacterImage.version_id,
        CharacterImage.format, CharacterImage.quality_level,
        CharacterImage.is_view_default, CharacterImage.file_id.is_(None).label("empty"),
        FileItem.id.label("file_id"), FileItem.size_bytes,
    ).join(CharacterImage, CharacterImage.character_id == Character.id).outerjoin(
        FileItem, (FileItem.id == CharacterImage.file_id) & (FileItem.tenant_id == tenant_id)
        & FileItem.deleted_at.is_(None) & FileItem.delete_requested_at.is_(None),
    ).where(Character.project_id == project_id).order_by(CharacterImage.id)
    people = await people_inventory(connection, tenant_id, project_id)
    blocked_roles = {item["id"] for item in people["characters"] if item["decision"] == "blocked"}
    scenes, drafts = await dynamic_references(connection, project_id)
    rows = (await connection.execute(statement)).mappings().all()
    tasks, uncertain = await slot_tasks(connection, tenant_id, project_id, rows)
    members = []
    for row in rows:
        dependent = dependencies[row.member_id]
        scene_refs = scenes[row.character_id] if row.is_primary or row.is_view_default else []
        draft_refs = [ref for ref in drafts[row.character_id] if row.is_primary or ref["file_id"] == row.file_id]
        slot = str(row.member_id)
        linked = tasks[slot]
        if slot in uncertain:
            decision, reason = "blocked", "任务归属或父角色尚未核实"
        elif linked:
            decision, reason = "blocked", "历史任务仍需旧编号"
            if any(task["stage"] == "submission_unknown" for task in linked):
                reason = "外发未知，保留原任务与槽位"
            elif any(task["status"] in ("running", "queued") for task in linked):
                reason = "任务在途，保留原槽位"
            elif all(task["error_code"] == "character_profile_retired" for task in linked):
                reason = "停止未发，仍保留原任务编号与槽位"
        elif scene_refs or draft_refs:
            decision, reason = "blocked", "场次对象或分镜草稿仍需核对角色主图或视角默认图"
        elif dependent:
            decision, reason = "blocked", "仍有参考依赖旧成员"
        elif row.character_id in blocked_roles:
            decision, reason = "blocked", "选角指向失效对象或其他范围，需单独核对"
        elif row.prompt_overrides != {}:
            decision, reason = "review", "旧成员含人工提示词设置，请核对原始资料"
        elif row.empty and not _untouched(row):
            decision, reason = "review", "空槽含人工设置、编辑历史或默认选择，请核对原始资料"
        elif row.empty:
            decision, reason = "candidate", "无文件、任务或已知使用的旧空槽，待批准"
        elif not row.file_id or row.size_bytes is None:
            decision, reason = "review", "原件信息不足，需人工核实"
        else:
            decision, reason = "candidate", "仅拟解除旧档案成员，保留原件和固定参考，其他使用与原件仍需核实"
        public = {key: value for key, value in row.items()
                  if key not in ("prompt_overrides", "width", "height", "version_id", "format", "quality_level")}
        if row.prompt_overrides != {}:
            public["review_fields"] = ["prompt_overrides"]
        members.append({**public, "tasks": linked, "scene_references": scene_refs, "draft_references": draft_refs,
                        "fixed_references": fixed[row.file_id], "member_references": dependent,
                        "decision": decision, "reason": reason})
    report = {"tenant_id": tenant_id, "project_id": project_id, "members": members}
    report["people"] = people
    await original_records(connection, report, positions)
    return report


async def audit(connection, args, requested):
    """共用结构仍有运行时读取。只核对显式列出的整库范围，不签发解除计划。"""
    target = await scope(connection, args)
    query = select(Project.tenant_id, Project.id)
    projects = sorted(list(row) for row in await connection.execute(query))
    if (not isinstance(requested, list) or sorted(requested) != projects
            or [args.tenant_id, args.project_id] not in projects):
        raise ValueError
    summaries = []
    for tenant, project in projects:
        report = await inventory(connection, tenant, project)
        members = report["members"]
        summaries.append({
            "tenant_id": tenant, "project_id": project, "members": len(members),
            "blocked_members": sum(item["decision"] == "blocked" for item in members),
            "review_members": sum(item["decision"] == "review" for item in members),
            "selected": sum(bool(item["actor_id"]) for item in report["people"]["characters"]),
            "file_records": len(report["files"]),
            "member_references": sum(len(item["member_references"]) for item in members),
            "dynamic_references": sum(len(item["scene_references"]) + len(item["draft_references"])
                                      for item in members),
        })
    # 另计已移除目标及缺少项目依据的历史任务，不把仍能关联到成员的任务当成全集。
    tasks = select(Task.status, Task.stage, Task.target_type)
    states = Counter()
    slot_states = Counter()
    for status, stage, kind in await connection.execute(tasks):
        state = "submission_unknown" if stage == "submission_unknown" else status
        states[state] += 1
        if kind in ("character_image_slot", "actor_image_slot"):
            slot_states[state] += 1
    return {
        "scope": target, "projects": summaries, "task_states": states, "slot_tasks": slot_states, "decision": "blocked",
        "retained": ["character_album_reads", "portrait_task_history", "file_usage_protection"],
        "unverified": ["other_databases", "old_clients", "old_workers", "pending_messages",
                       "source_confirmation", "file_access", "approval", "recovery", "expected_diff"],
    }


async def run(connection, args):
    """提交解除使用串行化事务，读锁保持到提交。未确认计划时拒绝执行。"""
    if args.action == "restore":
        await connection.execute(text("START TRANSACTION"))
        request = json.load(sys.stdin)
        await prepare_restore(connection, args, request)
        report = await inventory(connection, args.tenant_id, args.project_id)
        plan, _ = await recovery_plan(connection, args, report, request)
        return await restore(connection, plan, request)
    if args.action == "release":
        if not os.environ.get("JELLYFISH_RELEASE_APPROVAL") or not os.environ.get("JELLYFISH_RELEASE_BACKUP"):
            raise ValueError
        await connection.execute(text("START TRANSACTION"))
    elif args.action == "rehearse":
        if not os.environ.get("JELLYFISH_REHEARSAL_APPROVAL"):
            raise ValueError
        await connection.execute(text("START TRANSACTION WITH CONSISTENT SNAPSHOT"))
    else:
        await connection.execute(text("START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY"))
    if args.action == "audit":
        return await audit(connection, args, json.load(sys.stdin))
    result = await inventory(connection, args.tenant_id, args.project_id)
    if args.action in ("plan", "rehearse", "release"):
        request = json.load(sys.stdin)
        plan, row = await recovery_plan(connection, args, result, request)
        if args.action == "plan":
            return plan
        if args.action == "release":
            return await release(connection, plan, row, request)
        return await rehearse(connection, plan, row, request)
    return result


async def main():
    """仅独立批准的解除或恢复可以提交，错误不回显连接或业务载荷。"""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["inventory", "audit", "verify", "plan", "rehearse", "release", "restore"])
    parser.add_argument("--tenant-id", required=True)
    parser.add_argument("--project-id", required=True)
    parser.add_argument("--api-port", type=int)
    parser.add_argument("--member-id", type=int)
    args = parser.parse_args()
    try:
        level = "SERIALIZABLE" if args.action in ("release", "restore") else "REPEATABLE READ"
        engine = create_async_engine(inventory_url(), isolation_level=level)
        try:
            async with engine.connect() as connection:
                result = await run(connection, args)
        finally:
            await engine.dispose()
        if args.action == "verify":
            verify(result, json.load(sys.stdin), args.api_port)
    except (OSError, ValueError, SQLAlchemyError, TypeError, AttributeError, KeyError):
        parser.error("请核实专用合成库、租户、项目及参考数据")
    print(json.dumps(result, ensure_ascii=False, sort_keys=True))
    if args.action == "audit":
        sys.exit(1)


if __name__ == "__main__":
    asyncio.run(main())

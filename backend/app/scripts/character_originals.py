"""仅用本机合成服务的当前权限核实原件。核验结果不授权执行解除。"""
import hashlib
import re

import httpx
from sqlalchemy import select

from app.models import Character, CharacterLook, CharacterLookImage, FileItem, FileUsage, Project
from app.services.studio.file_usages import ordinary_ownership


async def original_records(connection, report, references):
    """按位置记录文件身份，保留孤立参考。预览键与原件分开，禁止导出私有键。"""
    positions = list(references)
    for member in report["members"]:
        positions.append({"member_id": member["member_id"], "character_id": member["character_id"],
                          "file_id": member["file_id"]})
    statement = select(CharacterLook.id, CharacterLookImage.id, CharacterLookImage.file_id).select_from(
        CharacterLookImage).join(CharacterLook).join(Character).where(
        Character.project_id == report["project_id"]).order_by(CharacterLookImage.id)
    for look, image, file_id in await connection.execute(statement):
        positions.append({"look_id": look, "look_image_id": image, "file_id": file_id})
    ids = {pos["file_id"] for pos in positions if pos["file_id"]}
    ids.update(photo["file_id"] for photo in report["people"]["photos"] if photo["file_id"])
    statement = select(FileItem.id, FileItem.size_bytes, FileItem.content_hash,
                       FileItem.thumbnail_key.is_not(None).label("has_preview")).where(
        FileItem.tenant_id == report["tenant_id"], FileItem.id.in_(ids),
        FileItem.deleted_at.is_(None), FileItem.delete_requested_at.is_(None))
    report["positions"] = positions
    files = report["files"] = {
        row.id: {**row, "project_ids": [], "ordinary_project_ids": []}
        for row in (await connection.execute(statement)).mappings()
    }
    registrations = select(FileUsage.file_id, FileUsage.project_id, FileUsage.usage_kind, FileUsage.source_ref).join(
        Project, Project.id == FileUsage.project_id).where(
        Project.tenant_id == report["tenant_id"], FileUsage.file_id.in_(files)).order_by(FileUsage.project_id)
    for usage in await connection.execute(registrations):
        record = files[usage.file_id]
        if usage.project_id not in record["project_ids"]:
            record["project_ids"].append(usage.project_id)
        if ordinary_ownership(usage) and usage.project_id not in record["ordinary_project_ids"]:
            record["ordinary_project_ids"].append(usage.project_id)
    for member in report["members"]:
        record = files.get(member["file_id"])
        if record and report["project_id"] not in record["ordinary_project_ids"]:
            member["ownership_block"] = "须先保留本项目独立归属与原件读取依据"
            if member["decision"] != "blocked":
                member.update(decision="blocked", reason=member["ownership_block"])


def read_original(client, record, project_id, expected):
    """只下载原件。缺少可独立核对的摘要时不把现读值当作依据。"""
    if not record or not re.fullmatch(r"[\w-]+", record["id"]):
        return {"error": "record"}
    path = "/api/v1/studio/files/" + record["id"]
    try:
        response = client.get(path)
        if response.status_code != 200:
            return {"error": "access"}
        info = response.json()["data"]
        if info["id"] != record["id"] or project_id not in info["projects"]:
            return {"error": "access"}
        digest = hashlib.sha256()
        size = 0
        with client.stream("GET", path + "/download") as download:
            if download.status_code != 200:
                return {"error": "download"}
            for chunk in download.iter_bytes():
                digest.update(chunk)
                size += len(chunk)
    except (httpx.HTTPError, ValueError, KeyError, TypeError):
        return {"error": "unavailable"}
    result = {"size_bytes": size, "sha256": digest.hexdigest()}
    if not size or size != record["size_bytes"] or size != info["size_bytes"]:
        result["error"] = "size"
    elif digest.hexdigest() != expected or record["content_hash"] not in (None, expected):
        result["error"] = "digest"
    return result


def mismatched_references(report):
    """即使初始清单已有错配，也不能仅凭两次相同放行。"""
    members = {item["member_id"]: item for item in report["members"]}
    for pos in report["positions"]:
        if pos.get("source_kind") == "character":
            source = members.get(pos["source_image_id"])
            if (not source or source["file_id"] != pos["file_id"]
                    or source["character_id"] != pos["source_id"]):
                yield pos


def verify(report, baseline, port):
    """与独立保留的旧清单和上传摘要逐份比对。保留原有业务阻塞。"""
    prior = baseline["inventory"]
    if not 1 <= port <= 65535 or any(prior[key] != report[key] for key in ("tenant_id", "project_id")):
        raise ValueError
    previous = {item["member_id"]: item for item in prior["members"]}
    files = report["files"]
    with httpx.Client(base_url=f"http://127.0.0.1:{port}", trust_env=False) as client:
        # 库及项目演员照片单列归属，不能用本项目授权替代库权限下载。
        for key in sorted({pos["file_id"] for pos in report["positions"] if pos["file_id"] in files}):
            record = files[key]
            expected = baseline["hashes"].get(key) or prior["files"].get(key, {}).get("content_hash")
            record["original"] = read_original(client, record, report["project_id"], expected)
    report["removed_positions"] = [p for p in prior["positions"] if p not in report["positions"]]
    report["added_positions"] = [p for p in report["positions"] if p not in prior["positions"]]
    mismatches = report["mismatched_references"] = list(mismatched_references(report))
    affected = {p["file_id"] for p in report["added_positions"] + report["removed_positions"] + mismatches}
    for item in report["members"]:
        old = previous.get(item["member_id"], {})
        item["expected_file_id"] = old.get("file_id")
        if item["empty"] and old.get("empty"):
            continue
        key = item["file_id"]
        item["original"] = files.get(key, {}).get("original", {"error": "record"})
        if key in affected or key != item["expected_file_id"] or item["original"].get("error"):
            item.update(decision="blocked", reason="文件身份、使用位置或原件尚未核实")
    report["originals_verified"] = bool(report["positions"]) and not affected and all(
        "error" not in files.get(pos["file_id"], {}).get("original", {"error": "record"})
        for pos in report["positions"])

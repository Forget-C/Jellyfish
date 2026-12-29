"""目录只汇总可见依赖。认定闲置还须核清任务、登记、持有依据和保护引用。"""

from collections import defaultdict
from dataclasses import dataclass, replace
from datetime import UTC, datetime

from sqlalchemy import select

from app.api.utils import apply_keyword_filter
from app.models.directing import CutFrame, Take
from app.models.studio import FileItem, FileUsage, Project
from app.schemas.studio.files import FileRead
from app.services.generation_canvas.files import canvas_locations
from app.services.studio.entity_specs import ASSET_IMAGE_KINDS, entity_spec
from app.services.studio.file_access import file_condition
from app.services.studio.file_history_impacts import directory_reports
from app.services.studio.file_locations import file_measurements, fixed_locations, usage_status, verified_registrations
from app.services.studio.file_scope import project_private_file_query
from app.services.studio.file_receipts import known_upload_ids
from app.services.studio.files import build_file_service
from app.services.studio.project_access import readable_projects
from app.services.studio.plan_references import visible_plan_references
from app.services.studio.look_file_locations import look_file_locations
from app.services.task_queries import TaskQueries


@dataclass(frozen=True)
class FileRanges:
    """闭区间。时间仅对可核实来源的完整生成输出生效。"""

    start: datetime | None
    end: datetime | None
    minimum: int | None
    maximum: int | None
    shortcut: str | None = None
    shared_only: bool = False
    search: str | None = None
    tag: str | None = None


async def _candidates(db, query, ranges):
    """沿用目录的有效原件范围，位置交集不得改变核实跨项目用途的范围。"""
    stmt = select(FileItem.id).where(
        FileItem.delete_requested_at.is_(None), FileItem.deleted_at.is_(None),
        FileItem.is_project_cover.is_(False), await file_condition(db),
    )
    if ranges.shared_only:
        private = project_private_file_query()
        stmt = stmt.where(~FileItem.id.in_(select(private.c.file_id).where(private.c.file_id.is_not(None))))
    if query.project_id is not None:
        stmt = stmt.where(FileItem.id.in_(select(FileUsage.file_id).where(FileUsage.project_id == query.project_id)))
    if query.position_ids is not None:
        stmt = stmt.where(FileItem.id.in_(query.position_ids))
    if query.file_type is not None:
        stmt = stmt.where(FileItem.type == query.file_type)
    if ranges.minimum is not None:
        stmt = stmt.where(FileItem.size_bytes >= ranges.minimum)
    if ranges.maximum is not None:
        stmt = stmt.where(FileItem.size_bytes <= ranges.maximum)
    # 登记时间仅预筛选，随后还须核实媒体输出及其可见范围。
    if ranges.start:
        stmt = stmt.where(FileItem.created_at >= ranges.start.astimezone(UTC).replace(tzinfo=None))
    if ranges.end:
        stmt = stmt.where(FileItem.created_at <= ranges.end.astimezone(UTC).replace(tzinfo=None))
    stmt = apply_keyword_filter(stmt, q=query.q, fields=[FileItem.display_name])
    if not ranges.search and not ranges.tag:
        return set(await db.scalars(stmt))
    # 只比较获准的显示名与单个标签，避免 JSON 序列化、通配符及数据库排序规则改变匹配范围。
    needle = (ranges.search or "").lower()
    rows = await db.execute(stmt.add_columns(FileItem.display_name, FileItem.tags))
    return {
        key for key, name, tags in rows
        if (not ranges.tag or ranges.tag in tags)
        and (needle in name.lower() or any(needle in tag.lower() for tag in tags))
    }


async def _assets(db, ids, projects):
    """与详情的封面、图片成员、长期参考同源。无法确认持有方的引用只阻止闲置结论。"""
    used = set(await db.scalars(select(Project.cover_file_id).where(
        Project.id.in_(projects), Project.cover_file_id.in_(ids),
    )))
    locations, blocked = await look_file_locations(db, ids, projects)
    used.update(locations)
    plans, hidden = await visible_plan_references(db, ids, projects)
    used.update(row.file_id for row in plans)
    blocked.update(hidden)
    for kind in ASSET_IMAGE_KINDS:
        spec = entity_spec(kind)
        model, image = spec.model, spec.image_model
        members = select(image.file_id, model.id, model.project_id).select_from(image).outerjoin(
            model, getattr(image, spec.id_field) == model.id,
        ).where(image.file_id.in_(ids))
        for key, owner, pid in await db.execute(members):
            if owner and (pid is None or pid in projects):
                used.add(key)
            else:
                blocked.add(key)
        refs = select(model.project_id, model.references).where(model.references.is_not(None))
        for pid, entries in await db.execute(refs):
            for entry in entries or []:
                if isinstance(entry, dict) and entry.get("file_id") in ids:
                    (used if pid is None or pid in projects else blocked).add(entry["file_id"])
    return used, blocked


async def _directory_metadata(db, ids):
    if not ids:
        return {}, {}
    admin = db.access.principal.membership.is_tenant_admin
    projects = set(await readable_projects(db))
    usages = defaultdict(list)
    scope = {key: set() for key in ids}
    rows = select(FileUsage).where(FileUsage.file_id.in_(ids))
    if not admin:
        rows = rows.where(FileUsage.project_id.in_(projects))
    missing = set()
    for row in await db.scalars(rows):
        usages[row.file_id].append(row)
        if row.project_id in projects:
            scope[row.file_id].add(row.project_id)
        elif row.project_id:
            missing.add(row.file_id)
    notes = {}
    visible = {}
    canvases, incomplete_canvases = await canvas_locations(db, scope, notes=notes, visible=visible)
    reports, hidden = await directory_reports(db, scope, visible)
    tasks, generated, incomplete = await TaskQueries(db).files_locations(ids)
    used, blocked = await _assets(db, ids, projects)
    blocked.update(incomplete, missing, incomplete_canvases, hidden)
    owned = set(await db.scalars(known_upload_ids(ids)))
    directing = {key for key, entries in usages.items() if any(
        row.usage_kind in {"directing_take", "directing_reference"} for row in entries
    )}
    for model in (Take, CutFrame):
        protected = set(await db.scalars(select(model.file_id).where(model.file_id.in_(ids))))
        blocked.update(protected)
        directing.update(protected)
    states = {}
    for key in ids:
        fixed, pending = await fixed_locations(db, key, usages[key]) if key in directing else ([], [])
        active = bool(key in used or fixed or canvases[key] or any(t.state != "history" for t in tasks[key]))
        complete = admin and not pending and key not in blocked
        if complete and not active:
            known = bool(key in owned or scope[key] or tasks[key])
            complete = known and await verified_registrations(db, canvases[key], fixed, usages[key])
        states[key] = usage_status(active, complete, tasks[key] or key in notes or key in reports)
    measurements = await file_measurements(db, {
        key: generated.get(key) for key in ids
    })
    return states, measurements


async def _measurement_page(service, query, measurements):
    """只按可见值排序。两种方向都把未知值置尾，同值按文件身份稳定分页。"""
    ids = sorted(query.position_ids)
    known, unknown = [], []
    for key in ids:
        value = measurements[key][query.order]
        if value is None:
            unknown.append(key)
        else:
            known.append((key, value))
    known.sort(key=lambda pair: pair[1], reverse=query.is_desc)
    start = (query.page - 1) * query.page_size
    page = ([key for key, _ in known] + unknown)[start:start + query.page_size]
    if not page:
        return [], len(ids)
    items, _ = await service.list_files(replace(query, position_ids=set(page), order=None, page=1))
    rank = {key: index for index, key in enumerate(page)}
    return sorted(items, key=lambda item: rank[item.id]), len(ids)


async def _matching_files(db, status, query, ranges, *, all_ids=False):
    """目录分页与跨页选择共用可见范围。全选只取身份，不按页重放条件。"""
    if status in {"unused", "history"} and not db.access.principal.membership.is_tenant_admin:
        return replace(query, position_ids=set()), {}, {}
    timed = ranges.start or ranges.end or ranges.shortcut == "unselected"
    by_measurement = query.order in {"generated_at", "size_bytes"}
    needs_metadata = status or timed or by_measurement
    states = measurements = None
    if all_ids or any((ranges.search, ranges.tag, ranges.shared_only, needs_metadata,
            ranges.minimum is not None, ranges.maximum is not None)):
        matches = await _candidates(db, query, ranges)
        if needs_metadata:
            states, measurements = await _directory_metadata(db, matches)
            if timed:
                matches = {key for key in matches if measurements[key]["generated_at"] is not None}
            if ranges.shortcut == "unselected":
                matches = {key for key in matches if states[key] == "history"}
            if status:
                matches = {key for key in matches if states[key] == status or (
                    status == "unused" and states[key] == "history"
                )}
        query = replace(query, position_ids=matches)
    return query, states, measurements


async def matching_file_ids(db, status, query, ranges) -> list[str]:
    """单次查询范围内去重，排序变化不改变选择。"""
    matched, _, _ = await _matching_files(db, status, query, ranges, all_ids=True)
    return sorted(matched.position_ids)


async def list_file_usage(db, status, query, ranges):
    """有状态条件时先筛选后计数、排序和分页。无条件只计算当页的使用状态。"""
    service = build_file_service(db)
    query, states, measurements = await _matching_files(db, status, query, ranges)
    by_measurement = query.order in {"generated_at", "size_bytes"}
    if by_measurement:
        items, total = await _measurement_page(service, query, measurements)
    else:
        items, total = await service.list_files(query)
    if states is None or measurements is None:
        states, measurements = await _directory_metadata(db, {item.id for item in items})
    return [
        FileRead.model_validate(item).model_copy(update={"usage_status": states[item.id], **measurements[item.id]})
        for item in items
    ], total

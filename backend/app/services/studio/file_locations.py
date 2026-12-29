"""文件详情中的业务位置只取自实际使用方，目录登记不参与累加。"""

from dataclasses import asdict
from datetime import UTC
from hashlib import sha256
import json

from pydantic import ValidationError
from sqlalchemy import select

from app.core.tenant_access import TenantAsyncSession
from app.core.contracts.file_service import FileConflict, FileNotFound, FileUsageRecord, FileView
from app.models.directing import CutFrame, CutTakeReference, DirectingRevision, ProjectStyleRecord, Sequence, Take
from app.models.studio_file_usages import FileProjectReceipt
from app.models.task import TaskInput, TaskOutput
from app.models.studio import Chapter, FileItem, FileUsage, Project

from app.schemas.studio.files import FileAssetLocation, FileDetailRead, FileFixedLocation, FileUsageRead
from app.services.directing.store import CONTRACTS
from app.services.generation_canvas.files import canvas_locations
from app.services.studio.file_access import file_read_basis
from app.services.studio.file_history_impacts import report_impacts
from app.services.studio.file_metadata import SqlAlchemyFileMetadataRepository
from app.services.studio.file_receipts import known_upload_ids
from app.services.studio.file_scope import CANVAS_MCP_UPLOAD_USAGE, mcp_upload_origin
from app.services.studio.file_usages import ordinary_ownership, removable_upload, verified_canvas_usage
from app.services.studio.plan_references import visible_plan_references
from app.services.studio.look_file_locations import look_file_locations
from app.services.task_queries import TaskQueries
from app.services.studio.entity_specs import ASSET_IMAGE_KINDS, entity_spec
from app.services.studio.project_access import allows_project, readable_projects, require_project
from app.services.studio.resource_references import saved_reference_matches


async def asset_locations(db: TenantAsyncSession, file_id: str) -> tuple[list[FileAssetLocation], bool]:
    """按图片成员定位，使用方所属项目与文件本身的归属分别授权。"""
    projects = set(await readable_projects(db))
    # 隐藏位置仍会使总数不完整，不能将可见数作为已核清的总数。
    hidden = False
    result = []
    covers = select(Project.id, Project.name).where(Project.cover_file_id == file_id).order_by(Project.id)
    for pid, name in await db.execute(covers):
        if pid not in projects:
            hidden = True
            continue
        result.append(FileAssetLocation(kind="cover", project_id=pid, project_name=name, asset_id=pid, asset_name=name))
    for kind in ASSET_IMAGE_KINDS:
        spec = entity_spec(kind)
        model, image = spec.model, spec.image_model
        owners = select(model.id, model.name, model.project_id, Project.name).select_from(model).outerjoin(
            Project, Project.id == model.project_id,
        ).order_by(model.id)
        query = owners.add_columns(image.id, image.view_angle).join(
            image, getattr(image, spec.id_field) == model.id,
        ).where(image.file_id == file_id).order_by(image.id)
        for owner, name, pid, project, member, angle in await db.execute(query):
            if pid is not None and pid not in projects:
                hidden = True
                continue
            result.append(FileAssetLocation(
                kind=kind, project_id=pid, project_name=project, asset_id=owner, asset_name=name, image_id=member,
                view_angle=angle if kind == "actor" else None,
            ))
        references = owners.add_columns(model.references).where(
            saved_reference_matches(db, model, {"file_id": file_id}),
        )
        for owner, name, pid, project, entries in await db.execute(references):
            if pid is not None and pid not in projects:
                hidden = True
                continue
            seen = set()
            for entry in entries:
                if not isinstance(entry, dict) or entry.get("file_id") != file_id:
                    continue
                role, source = entry.get("role"), entry.get("source_image_id")
                if (role, source) in seen:
                    continue
                seen.add((role, source))
                result.append(FileAssetLocation(
                    kind=kind, project_id=pid, project_name=project, asset_id=owner, asset_name=name,
                    reference_role=role, source_image_id=source,
                ))
    looks, blocked = await look_file_locations(db, {file_id}, projects)
    result.extend(looks[file_id])
    return result, hidden or bool(blocked)


def _mentions_file(value, file_id: str) -> bool:
    """只核对固定正文中结构化的原件字段，不匹配备注文本或相似编号。"""
    if isinstance(value, dict):
        return (value.get("file_id") == file_id or value.get("preview_file_id") == file_id
                or any(_mentions_file(child, file_id) for child in value.values()))
    return isinstance(value, list) and any(_mentions_file(child, file_id) for child in value)


async def _revision_uses_file(db, row, file_id):
    """剪辑使用选中的 Take，提示词沿用指定计划单元，二者未必在正文重复存文件 ID。"""
    try:
        revision = CONTRACTS[row.revision_kind].model_validate(row.body)
    except (KeyError, ValidationError):
        return False
    if _mentions_file(row.body, file_id):
        return True
    takes = select(CutTakeReference.take_id).join(
        Take, Take.id == CutTakeReference.take_id,
    ).where(CutTakeReference.revision_id == row.record_id, Take.sequence_id == row.sequence_id,
            Take.file_id == file_id)
    if row.revision_kind == "cut":
        # 旧索引不能代替剪辑中实际选择的 Take。
        takes = takes.where(Take.id.in_([item.take_id for item in revision.items if item.kind == "media"]))
    if await db.scalar(takes.limit(1)):
        return True
    if row.revision_kind != "prompt":
        return False
    plan = await db.scalar(select(DirectingRevision.payload).where(
        DirectingRevision.id == revision.plan_revision_id,
        DirectingRevision.sequence_id == row.sequence_id, DirectingRevision.kind == "plan",
    ))
    try:
        units = CONTRACTS["plan"].model_validate(plan).units
    except ValidationError:
        return False
    return any(
        binding.file_id == file_id
        for unit in units if unit.id == revision.unit_id for binding in unit.references
    )


async def fixed_locations(
    db: TenantAsyncSession, file_id: str, usages: list[FileUsageRecord],
) -> tuple[list[FileFixedLocation], list[int]]:
    """Take 和剪辑帧独立于目录保留。可由调用方填写的来源须与真实记录相符。"""
    projects = await readable_projects(db)
    pending = {
        (row.project_id, row.chapter_id, row.usage_kind, row.source_ref): row.id
        for row in usages if row.usage_kind in ("directing_take", "directing_reference")
    }
    result = []
    scene = select(
        Project.id.label("project_id"), Project.name.label("project_name"),
        Chapter.id.label("chapter_id"), Chapter.title.label("chapter_title"),
        Sequence.id.label("sequence_id"), Sequence.title.label("sequence_title"),
    ).select_from(Sequence).join(Chapter, Chapter.id == Sequence.chapter_id).join(
        Project, Project.id == Chapter.project_id,
    ).where(Project.id.in_(projects))
    for model, kind in ((Take, "take"), (CutFrame, "frame")):
        query = scene.join(model, model.sequence_id == Sequence.id).add_columns(model.id.label("record_id"))
        if model is CutFrame:
            query = query.add_columns(CutFrame.take_id, CutFrame.at_ms)
        for row in (await db.execute(query.where(model.file_id == file_id).order_by(model.id))).mappings():
            result.append(FileFixedLocation(kind=kind, **row))
            key = ("directing_take", row.record_id) if model is Take else (
                "directing_reference", f"frame:{row.take_id}:{row.at_ms}",
            )
            pending.pop((row.project_id, row.chapter_id, *key), None)

    for model, kind, usage_kind in (
        (Take, "annotation", "directing_take"), (DirectingRevision, "revision", "directing_reference"),
    ):
        refs = [ref for _, _, usage, ref in pending if usage == usage_kind]
        if not refs:
            continue
        body = Take.annotation if model is Take else DirectingRevision.payload
        query = scene.join(model, model.sequence_id == Sequence.id).add_columns(
            model.id.label("record_id"), body.label("body"),
        ).where(model.id.in_(refs)).order_by(model.id)
        if model is DirectingRevision:
            query = query.add_columns(DirectingRevision.kind.label("revision_kind"))
        for row in (await db.execute(query)).mappings():
            key = (row.project_id, row.chapter_id, usage_kind, row.record_id)
            if key not in pending:
                continue
            if (_mentions_file(row.body, file_id) if model is Take else await _revision_uses_file(db, row, file_id)):
                pending.pop(key)
                result.append(FileFixedLocation(kind=kind, **row))

    styles = [ref[6:] for _, _, usage, ref in pending if usage == "directing_reference" and ref.startswith("style:")]
    if styles:
        query = select(ProjectStyleRecord, Project.name).join(
            Project, Project.id == ProjectStyleRecord.project_id,
        ).where(Project.id.in_(projects), ProjectStyleRecord.id.in_(styles)).order_by(ProjectStyleRecord.id)
        for style, name in await db.execute(query):
            key = (style.project_id, None, "directing_reference", "style:" + style.id)
            if key in pending and _mentions_file(style.payload, file_id):
                pending.pop(key)
                result.append(FileFixedLocation(
                    kind="style", record_id=style.id, project_id=style.project_id, project_name=name,
                ))
    return result, sorted(pending.values())


def _visible_registrations(usages, admin, unverified):
    """受限用户的业务位置只由各领域授权返回，避免从原始登记反查私人任务和卡片。"""
    result = []
    for row in usages:
        if admin or ordinary_ownership(row):
            result.append(FileUsageRead.model_validate(row))
        elif row.id in unverified:
            result.append(FileUsageRead.model_validate(row).model_copy(update={"source_ref": ""}))
    return result


async def file_measurements(db, sources):
    """只认授权可见的唯一媒体输出。完整原件与输出在同一事务登记，上传或副本不推算。"""
    if not sources:
        return {}
    rows = select(FileItem.id, FileItem.size_bytes, FileItem.storage_key, FileItem.created_at).where(
        FileItem.id.in_(sources),
    )
    result = {}
    for key, size, storage_key, created in await db.execute(rows):
        task = sources[key]
        generated = task and storage_key.startswith(f"generated/{task}/")
        result[key] = {
            "size_bytes": size,
            "generated_at": created.replace(tzinfo=UTC) if generated else None,
        }
    return result


async def file_usage_detail(db: TenantAsyncSession, view: FileView, usages: list[FileUsageRecord]) -> FileDetailRead:
    """各使用方按业务位置和用途去重。归属与历史另列，不参与实际依赖计数。"""
    tasks, generation_task_id = await TaskQueries(db).file_locations(view.id)
    ids = {row.project_id for row in usages if row.project_id}
    projects = dict((await db.execute(
        select(Project.id, Project.name).where(Project.id.in_(ids)).order_by(Project.id),
    )).tuples().all()) if ids else {}
    notes = {}
    visible = {}
    scope = {pid for pid in projects if await allows_project(db, pid, "read")}
    locations, incomplete = await canvas_locations(db, {view.id: scope}, notes=notes, visible=visible)
    reports, restricted = await report_impacts(db, view.id, visible)
    canvases = locations[view.id]
    assets, blocked = await asset_locations(db, view.id)
    fixed, unverified = await fixed_locations(db, view.id, usages)
    plans, hidden = await visible_plan_references(db, {view.id}, projects)
    blocked = blocked or bool(hidden) or restricted or scope != projects.keys()
    count = len(plans) + len(assets) + len(fixed) + len(canvases) + sum(task.state != "history" for task in tasks)
    admin = db.access.principal.membership.is_tenant_admin
    measurements = await file_measurements(db, {view.id: generation_task_id})
    detail = FileDetailRead(
        **measurements.get(view.id, {}),
        read_basis=None if view.deleted else await file_read_basis(db, view.id),
        **asdict(view), usages=_visible_registrations(usages, admin, unverified),
        plan_locations=plans, fixed_locations=fixed, unverified_directing_usages=unverified, projects=projects,
        removal_project_ids=[pid for pid in projects if not view.deleted and await allows_project(db, pid, "delete")],
        canvas_locations=canvases if canvases or view.id not in incomplete else None,
        report_impacts=reports, material_notes=notes.get(view.id, {}), task_locations=tasks, generation_task_id=generation_task_id,
        asset_locations=assets, visible_usage_count=count,
    )
    complete = admin and not blocked and ids == projects.keys() and view.id not in incomplete and not unverified and not view.deleted
    if complete and await _verified_dependencies(db, detail, usages):
        detail.usage_count = count
    detail.usage_status = usage_status(bool(count), detail.usage_count is not None, tasks or detail.material_notes or reports)
    # history 已核实全量使用和来源，仍须有权处理每一项归属。受理时须锁内重读本详情。
    if detail.usage_status == "history" and set(detail.removal_project_ids) == projects.keys():
        detail.history_eligibility = "extra_confirmation" if detail.material_notes or reports else "eligible"
    detail.can_request_deletion = (
        admin and detail.usage_status == "unused"
        and all(row.usage_kind == CANVAS_MCP_UPLOAD_USAGE for row in usages)
    )
    if await _ordinary_history_output(db, detail, usages) or await _ordinary_history_input(db, detail, usages):
        detail.can_request_deletion = True
        if len(projects) == 1:
            detail.deletion_project_id = next(iter(projects))
        detail.deletion_revision = await _deletion_revision(db, view.id, usages, len(projects), history=detail)
    elif detail.usage_status == "history":
        detail.history_eligibility = "retain"
    elif (admin and detail.usage_status == "unused" and projects and len(detail.removal_project_ids) == len(projects)
            and await _ordinary_upload(db, view.id, projects, usages)):
        if len(projects) == 1:
            detail.deletion_project_id = next(iter(projects))
        else:
            detail.can_request_deletion = True
        detail.deletion_revision = await _deletion_revision(db, view.id, usages, len(projects))
    if detail.can_request_deletion or detail.deletion_project_id:
        # 批量清单还包括无项目原件和无版本直传件，均须绑定当前主体及具体登记。
        principal = db.access.principal
        rows = sorted((row.id, row.project_id, row.chapter_id, row.usage_kind, row.source_ref) for row in usages)
        snapshot = [principal.membership.tenant_id, principal.user.user_id, view.id, rows, detail.deletion_revision]
        detail.batch_revision = sha256(json.dumps(snapshot).encode()).hexdigest()
    return detail


async def _ordinary_history_output(db, detail, usages):
    """有登记时核对场次节点。独立画布删除会解除全部运行登记，仅凭本人已发布的唯一历史输出核实。"""
    if not usages and detail.history_eligibility == "eligible" and len(detail.task_locations) == 1:
        from app.models.generation_canvas import CanvasRunNode
        from app.models.task import Task

        task = detail.task_locations[0]
        if task.role != "output" or task.state != "history" or task.task_id != detail.generation_task_id:
            return False
        rows = await db.execute(select(Task.initiator_user_id, TaskOutput.ordinal, FileItem.storage_key)
            .select_from(Task).join(TaskOutput, TaskOutput.task_id == Task.id)
            .join(FileItem, FileItem.id == TaskOutput.file_id)
            .where(Task.id == task.task_id, Task.project_id.is_(None), Task.target_type == "canvas_node",
                   Task.target_id.is_not(None), Task.is_legacy.is_(False), TaskOutput.file_id == detail.id,
                   TaskOutput.delivery_status == "published",
                   ~select(CanvasRunNode.id).where(CanvasRunNode.id == Task.target_id).exists()))
        outputs = rows.all()
        if len(outputs) != 1:
            return False
        user_id, ordinal, key = outputs[0]
        return user_id == db.access.principal.user.user_id and key == f"generated/{task.task_id}/{ordinal}"
    return (
        detail.history_eligibility in {"eligible", "extra_confirmation"}
        and detail.task_locations
        and all(task.state == "history" for task in detail.task_locations)
        and any(task.role == "output" for task in detail.task_locations)
        and any(row.usage_kind == "canvas_history" for row in usages)
        and all(row.usage_kind in {"canvas_history", "canvas_run"} or ordinary_ownership(row) for row in usages)
        and await _verified_history_inputs(db, detail, usages)
    )


async def _verified_history_inputs(db, detail, usages):
    """普通参考必须有已核实的画布节点登记，派生和报告输入另核来源。"""
    from app.models.generation_canvas import CanvasRunNode
    from app.models.task import Task
    from app.services.generation_canvas.checks import CHECK_REPORT_TARGET
    from app.services.task_service import CANVAS_MEDIA_PROCESSING

    inputs = {task.task_id for task in detail.task_locations if task.role == "input"}
    if not inputs:
        return True
    node_ids = [row.source_ref.partition(":")[2] for row in usages if row.usage_kind == "canvas_run"]
    registered = set(await db.scalars(select(CanvasRunNode.task_id).where(CanvasRunNode.id.in_(node_ids))))
    reports = {item.report_id for item in detail.report_impacts}
    rows = await db.execute(select(
        TaskInput.task_id, TaskInput.role_path, TaskInput.ordinal, Task.kind, Task.target_type, Task.target_id,
    ).join(Task, Task.id == TaskInput.task_id).where(TaskInput.file_id == detail.id))
    verified = set()
    for task_id, role, ordinal, kind, target_type, target_id in rows:
        processing = kind == CANVAS_MEDIA_PROCESSING and role == "source_video" and ordinal == 0
        check = (kind == "canvas_check" and role == "check_product"
                 and target_type == CHECK_REPORT_TARGET and target_id in reports)
        ordinary = task_id in registered and kind not in {"canvas_check", CANVAS_MEDIA_PROCESSING}
        if not (processing or check or ordinary):
            return False
        verified.add(task_id)
    return verified == inputs


async def _ordinary_history_input(db, detail, usages):
    """只释放普通上传的场次画布输入。全部历史任务都须有已核实的运行登记。"""
    if detail.history_eligibility == "retain" or any(
        task.role != "input" or task.state != "history" for task in detail.task_locations
    ):
        return False
    uploads = [row for row in usages if row.usage_kind != "canvas_run"]
    return (bool(uploads) and await _ordinary_upload(db, detail.id, detail.projects, uploads)
            and await _verified_history_inputs(db, detail, usages))


async def _deletion_revision(db, file_id, usages, project_count, *, history=None):
    """归属行和最近生效的回执共同标识本次核对，避免移除再加入时复用旧行号。"""
    receipt = await db.scalar(select(FileProjectReceipt.request_id).where(
        FileProjectReceipt.file_id == file_id, FileProjectReceipt.changed.is_(True),
    ).order_by(FileProjectReceipt.id.desc()).limit(1))
    if history:
        # 本人确认的历史原件即使只属一个项目也须提交版本，拒绝无版本旧删除请求。
        rows = sorted((row.id, row.project_id, row.usage_kind, row.source_ref) for row in usages)
        tasks = sorted((task.task_id, task.role) for task in history.task_locations)
        scope = [db.access.principal.user.user_id, file_id, rows, tasks, receipt]
        if history.material_notes:
            scope.append(sorted(history.material_notes.items()))
        if history.report_impacts:
            scope.append(sorted((item.report_id, item.canvas_id, item.check_card_id) for item in history.report_impacts))
        return sha256(json.dumps(scope).encode()).hexdigest()
    # 仅未发生归属变动的单项目直传保留无版本确认。
    if project_count == 1 and receipt is None:
        return None
    rows = sorted((row.id, row.project_id, row.usage_kind) for row in usages)
    return sha256(json.dumps([file_id, rows, receipt]).encode()).hexdigest()


async def _ordinary_upload(db, file_id, projects, usages):
    """仅允许解除普通上传归属。后补加入的项目不能单独证明原件来源。"""
    if not all(row.project_id in projects and row.usage_kind in {"upload", "generation_upload"}
               and not row.source_ref for row in usages):
        return False
    joined = await db.scalars(select(FileProjectReceipt.project_id).where(
        FileProjectReceipt.file_id == file_id, FileProjectReceipt.project_id.in_(projects),
        FileProjectReceipt.action == "join", FileProjectReceipt.changed.is_(True),
    ))
    return bool(projects.keys() - set(joined)) or bool(await db.scalar(known_upload_ids([file_id])))


def usage_status(active, complete, history):
    """可见依赖足以说明在用，只有完整核实后才能区分仅历史和未使用。"""
    if active:
        return "in_use"
    if not complete:
        return "unknown"
    return "history" if history else "unused"


async def _verified_dependencies(db, detail: FileDetailRead, usages: list[FileUsageRecord]) -> bool:
    """不能凭没有可见位置认定无依赖。零处结论须另核实原有保护条件。"""
    file_id = detail.id
    tasks = detail.task_locations
    if any(task.state == "unknown" for task in tasks) or not await verified_registrations(
            db, detail.canvas_locations, detail.fixed_locations, usages, detail.asset_locations,
    ):
        return False
    metadata = SqlAlchemyFileMetadataRepository(db)
    record = await metadata.get(file_id)
    needs_owner = not detail.visible_usage_count and not detail.projects and not tasks
    if (not record or record.deleted_at or record.delete_requested_at
            or (needs_owner and not await db.scalar(known_upload_ids([file_id])))):
        return False
    for relation, role in ((TaskInput, "input"), (TaskOutput, "output")):
        actual = await db.scalars(select(relation.task_id).where(relation.file_id == file_id))
        if set(actual) != {task.task_id for task in tasks if task.role == role}:
            return False
    if detail.visible_usage_count:
        return True
    try:
        await metadata.require_unreferenced(record, ignored_usage_ids=tuple(row.id for row in usages))
    except FileConflict:
        return False
    return True


async def verified_registrations(db, canvases, fixed, usages, assets=()):
    """核实已登记来源。制作记录在 fixed_locations 已逐项对照，未匹配时不会进入此处。"""
    card_refs = {
        (location.project_id, "canvas_content", f"{location.canvas_id}:{location.card_id}")
        for location in canvases if location.kind in {"card_content", "reference_image"}
    }
    card_refs.update((location.project_id, "canvas_content", location.selection_ref)
                     for location in canvases if location.kind == "selection" and location.selection_ref)
    card_refs.update(
        (location.project_id, "generation_upload", f"{location.canvas_id}:media:{location.card_id}")
        for location in canvases if location.kind == "current_output"
    )
    card_refs.update((location.project_id, "canvas_content", f"{location.canvas_id}:cover")
                     for location in canvases if location.kind == "cover")
    members = {(asset.project_id, asset.look_image_id) for asset in assets
               if asset.look_image_id and not asset.borrowed}
    for row in usages:
        if row.usage_kind == "character_look" and (row.project_id, row.source_ref) in members:
            continue
        if row.usage_kind == CANVAS_MCP_UPLOAD_USAGE:
            origin = select(FileUsage.id).join(FileItem, FileItem.id == FileUsage.file_id).where(
                FileUsage.id == row.id, FileUsage.file_id == row.file_id, mcp_upload_origin(FileUsage.source_ref),
            )
            if await db.scalar(origin) is None:
                return False
            continue
        if row.project_id and (removable_upload(row) or (row.usage_kind == "generated" and not row.source_ref)):
            continue
        if row.usage_kind in {"directing_take", "directing_reference"} and fixed:
            continue
        if (row.project_id, row.usage_kind, row.source_ref) in card_refs:
            continue
        if row.usage_kind not in {"canvas_run", "canvas_history"} or not await verified_canvas_usage(db, row):
            return False
    return True


async def request_file_deletion(
    db: TenantAsyncSession, file_id: str, project_id: str | None, confirmed_project_ids: list[str] | None = None,
    confirmed_revision: str | None = None, *, include_history: bool = False, batch_revision: str | None = None,
) -> bool:
    """锁内重新核实本人可处理的项目、用途及历史，解除已确认的归属后仍须通过底层保护。"""
    from app.services.studio.files import build_file_service

    if confirmed_project_ids is not None and confirmed_revision is None:
        raise FileConflict("请重新核对文件归属和使用")
    # 共享锁阻止项目变更，并允许先取得原件锁的保存事务校验用途登记的项目外键。
    if confirmed_project_ids is not None:
        if project_id is not None or len(confirmed_project_ids) < 2 or len(set(confirmed_project_ids)) != len(confirmed_project_ids):
            raise FileConflict("请重新核对文件归属和使用")
        for pid in sorted(confirmed_project_ids):
            await require_project(db, pid, "delete", lock={"read": True})
    elif project_id is not None:
        await require_project(db, project_id, "delete", lock={"read": True})
    metadata = SqlAlchemyFileMetadataRepository(db)
    record = await metadata.get(file_id, for_update=True)
    # 旧版无申请号的 DELETE 保持幂等，空操作不得解释为本人受理。
    if batch_revision is not None and (not record or record.delete_requested_at or record.deleted_at):
        raise FileConflict("请重新核对文件归属和使用")
    if confirmed_revision is not None and not record:
        raise FileNotFound("File not found")
    if not record or record.delete_requested_at or record.deleted_at:
        if confirmed_revision is not None:
            raise FileConflict("请查回原申请")
        return False
    if record.id != file_id or record.is_project_cover:
        raise FileConflict("请核对原件或在项目设置中管理封面")
    service = build_file_service(db)
    view, usages = await service.get_file(file_id)
    detail = await file_usage_detail(db, view, usages)
    if batch_revision is not None and batch_revision != detail.batch_revision:
        raise FileConflict("请重新核对文件归属和使用")
    if include_history != (detail.history_eligibility == "extra_confirmation"):
        raise FileConflict("请重新核对文件归属和使用")
    if confirmed_revision != detail.deletion_revision:
        raise FileConflict("请重新核对文件归属和使用")
    if project_id is not None or confirmed_project_ids is not None:
        if confirmed_project_ids is not None:
            if not detail.can_request_deletion or set(confirmed_project_ids) != detail.projects.keys():
                raise FileConflict("请重新核对文件归属和使用")
        elif detail.deletion_project_id != project_id:
            raise FileConflict("请重新核对文件归属和使用")
        # 同一事务内仅解除核实过的归属和历史目录登记，保留任务和运行记录。最终全局保护拒绝时一起回滚。
        await metadata.remove_upload_retention(tuple(row.id for row in usages))
        if include_history:
            service = build_file_service(db, confirmed_history=detail)
        await service.request_delete(file_id)
        return True
    if detail.projects or not detail.can_request_deletion:
        # 保留可见长期参考的解除说明，未知或隐藏依赖不附带位置。
        await metadata.require_unreferenced(record)
        raise FileConflict("原件来源或依赖未核清，请保留文件")
    await service.request_delete(file_id)
    return True

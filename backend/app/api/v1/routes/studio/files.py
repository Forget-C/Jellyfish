"""文件素材相关路由：上传 / 下载 / 列表 / 详情。"""

from __future__ import annotations

from dataclasses import asdict, replace
from typing import Literal, cast
from urllib.parse import quote
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, Header, HTTPException, Query, UploadFile, status
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import AwareDatetime
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts.file_service import (
    FileConflict, FileDeleted, FileListQuery, FileNotFound, FilePatch, FileUpload, FileUploadError,
    FileUsageUpdate, InvalidFileRange,
)
from app.api.tenant import get_tenant_db
from app.core.tenant_access import TenantAsyncSession
from app.models.types import FileType
from app.schemas.common import ApiResponse, PaginatedData, created_response, empty_response, paginated_response, success_response
from app.schemas.studio import FileDetailRead, FileRead, FileUpdate
from app.schemas.studio.files import FileBatchManifest, FileBatchReceipt, FilePositions, FileProjectResult
from app.services.studio.file_batches import batch_receipt, register_batch, skip_batch_item, submit_batch_item
from app.services.studio.file_access import require_file_project
from app.services.studio.file_join import file_join_targets, join_file_project, remove_file_project
from app.services.studio.file_receipts import file_project_result
from app.services.studio.file_legacy import reject_system_origin, release_retention, update_file_metadata
from app.services.studio.file_locations import file_usage_detail, request_file_deletion
from app.services.studio.file_listing import FileRanges, list_file_usage, matching_file_ids
from app.services.studio.file_positions import file_positions, position_file_ids
from app.services.studio.files import build_file_service

router = APIRouter()


async def _file_filters(
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
    shared_only: bool = Query(False, description="仅列出无项目专属归属的原件"),
    generated_from: AwareDatetime | None = Query(None, description="生成输出登记时间下限，含端点，须带时区"),
    generated_until: AwareDatetime | None = Query(None, description="生成输出登记时间上限，含端点，须带时区"),
    min_size_bytes: int | None = Query(None, ge=0, le=2**63-1, description="最小字节数，含端点"),
    max_size_bytes: int | None = Query(None, ge=0, le=2**63-1, description="最大字节数，含端点"),
    shortcut: Literal["unselected", "deleted_card"] | None = Query(None, description="未选用历史成果或来源卡已删除"),
    usage_status: Literal["unused", "history", "in_use"] | None = Query(None, description="未使用包含已核清的仅历史项"),
    q: str | None = Query(None, description="关键字，过滤 name"),
    search: str | None = Query(None, description="显示名称或单个标签包含文本，忽略大小写"),
    tag: str | None = Query(None, description="精确匹配单个标签"),
    project_id: str | None = Query(None, description="按 file_usages 限定项目；提供后仅返回该项目下有关联记录的文件"),
    file_type: FileType | None = Query(None, description="按文件类型筛选"),
    chapter_id: str | None = Query(None, description="按章节身份筛选"),
    canvas_id: str | None = Query(None, description="按画布身份筛选当前卡片与画布成果"),
    chapter_title: str | None = Query(None, description="章节标题（精确匹配，与 project_id 联用）"),
):
    if generated_from and generated_until and generated_from > generated_until:
        raise HTTPException(status_code=422, detail="invalid_generation_range")
    if min_size_bytes is not None and max_size_bytes is not None and min_size_bytes > max_size_bytes:
        raise HTTPException(status_code=422, detail="invalid_size_range")
    if chapter_title is not None:
        if not project_id:
            raise HTTPException(
                status_code=400,
                detail="project_id is required when chapter_title or shot_title is set",
            )

    await require_file_project(db, project_id, "read")
    return usage_status, FileListQuery(
        q=q,
        project_id=project_id, file_type=file_type,
        position_ids=await position_file_ids(db, project_id, chapter_id, chapter_title, canvas_id, shortcut),
    ), FileRanges(generated_from, generated_until, min_size_bytes, max_size_bytes, shortcut, shared_only, search, tag)


@router.post("/deletion/batches/{batch_id}", operation_id="register_file_batch")
async def register_file_batch(
    batch_id: UUID, body: FileBatchManifest, db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[None]:
    """固定本人清单，不受理删除。"""
    if not db.access.principal.membership.is_tenant_admin:
        raise HTTPException(403, "仅租户管理员可删除文件")
    await register_batch(db, str(batch_id), body)
    return empty_response()


@router.post("/deletion/batches/{batch_id}/skip/{file_id}", operation_id="skip_file_batch_item")
async def skip_file_batch_item(
    batch_id: UUID, file_id: str, db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[None]:
    """本地未保存的选择阻断提交时，在本人原单记录未受理。"""
    if not db.access.principal.membership.is_tenant_admin:
        raise HTTPException(403, "仅租户管理员可操作删除申请")
    await skip_batch_item(db, str(batch_id), file_id)
    return empty_response()


@router.get("/deletion/batches", operation_id="read_file_batch")
async def read_file_batch(
    project_id: str | None = Query(None, min_length=1), batch_id: UUID | None = None,
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[FileBatchReceipt]:
    """按批号查回本人在此入口发起的申请，省略时返回最新一单。"""
    if not db.access.principal.membership.is_tenant_admin:
        raise HTTPException(403, "仅租户管理员可读取删除申请")
    receipt = await batch_receipt(db, project_id, str(batch_id) if batch_id else None)
    return ApiResponse[FileBatchReceipt].model_validate({"data": receipt})


@router.get("/selection", operation_id="file_selection")
async def file_selection(
    filters=Depends(_file_filters),
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[list[str]]:
    """固定当前筛选命中的可见文件身份，不授予删除或下载资格。"""
    return success_response(await matching_file_ids(db, *filters))


@router.get(
    "",
    response_model=ApiResponse[PaginatedData[FileRead]],
    summary="文件列表（分页）",
)
async def list_files_api(
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
    order: str | None = Query(None, description="name、created_at、updated_at、generated_at 或 size_bytes，生成时间和大小未知值置尾"),
    is_desc: bool = Query(False),
    page: int = Query(1, ge=1),
    page_size: int = Query(10, ge=1, le=100),
    filters=Depends(_file_filters),
) -> ApiResponse[PaginatedData[FileRead]]:
    usage, query, ranges = filters
    items, total = await list_file_usage(db, usage, replace(
        query, order=order, is_desc=is_desc, page=page, page_size=page_size,
    ), ranges)
    return paginated_response(
        items, page=page, page_size=page_size, total=total,
    )


@router.get("/deletion/failures", operation_id="file_deletion_failures")
async def list_deletion_failures(
    page: int = Query(1, ge=1), page_size: int = Query(10, ge=1, le=100),
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[PaginatedData[FileRead]]:
    """仅列出当前仍有权查看且因存储故障待重试的文件。"""
    items, total = await build_file_service(db).list_files(FileListQuery(
        page=page, page_size=page_size, delete_storage_failed=True,
    ))
    return paginated_response(
        [FileRead.model_validate(item) for item in items], page=page, page_size=page_size, total=total,
    )


@router.get("/filters/positions", operation_id="file_positions")
async def list_file_positions(
    project_id: str | None = None, db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[FilePositions]:
    """返回文件目录中可按身份筛选的项目、章节和画布。"""
    await require_file_project(db, project_id, "read")
    return success_response(await file_positions(db, project_id))


@router.post(
    "/upload",
    response_model=ApiResponse[FileRead],
    status_code=status.HTTP_201_CREATED,
    summary="上传文件并创建 FileItem 记录",
)
async def upload_file_api(
    file: UploadFile = File(..., description="要上传的二进制文件"),
    name: str | None = None,
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
    project_id: str | None = Form(None, description="可选：写入 file_usages 的项目 ID"),
    chapter_id: str | None = Form(None),

    usage_kind: str | None = Form(None, description="与 project_id 同时提供时写入 file_usages"),
    source_ref: str | None = Form(None),
) -> ApiResponse[FileRead]:
    reject_system_origin(usage_kind, source_ref)
    await require_file_project(db, project_id, "create", chapter_id)
    try:
        view = await build_file_service(db).upload_file(FileUpload(
            filename=file.filename, data=file.file, content_type=file.content_type, size=file.size,
            name=name, project_id=project_id, chapter_id=chapter_id,
            usage_kind=usage_kind, source_ref=source_ref,
        ))
    except FileUploadError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error
    except FileNotFound as error:
        raise HTTPException(status_code=404, detail=str(error)) from error
    return created_response(FileRead.model_validate(view))


@router.get(
    "/{file_id}/download",
    summary="下载文件二进制内容",
    response_class=StreamingResponse,
    responses={200: {"content": {"application/octet-stream": {"schema": {"type": "string", "format": "binary"}}}}},
)
async def download_file_api(
    file_id: str,
    range_header: str | None = Header(default=None, alias="Range"),
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
):
    """返回整文件或浏览器请求的单段字节。"""
    return await file_download_response(db, file_id, range_header)


@router.get(
    "/{file_id}/thumbnail",
    summary="读取文件的登记缩略图",
    response_class=StreamingResponse,
    responses={200: {"content": {"image/*": {"schema": {"type": "string", "format": "binary"}}}}},
)
async def file_thumbnail_api(
    file_id: str,
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
):
    """重新核实原件访问依据，不接受客户端指定派生路径。"""
    return await file_download_response(db, file_id, None, inline=True, thumbnail=True)


async def file_download_response(db: AsyncSession, file_id: str, range_header: str | None,
                                 *, inline: bool = False, thumbnail: bool = False) -> StreamingResponse:
    """Project the file service download with consistent HTTP and byte range semantics."""
    try:
        download = await build_file_service(db).download_file(file_id, range_header, thumbnail=thumbnail)
    except FileNotFound as error:
        raise HTTPException(status_code=404, detail=str(error)) from error
    except FileDeleted as error:
        raise HTTPException(status_code=410, detail=str(error)) from error
    except InvalidFileRange as error:
        raise HTTPException(
            status_code=416, detail=str(error), headers={"Content-Range": f"bytes */{error.total_size}"},
        ) from error

    disposition = "inline" if inline else "attachment"
    headers = {
        "Content-Disposition": f"{disposition}; filename*=UTF-8''{quote(download.filename)}",
        "Cache-Control": "private, no-store",
        "Accept-Ranges": "none" if thumbnail else "bytes",
        "Content-Length": str(len(download.content)),
    }
    status_code = 200
    if download.byte_range is not None:
        start, end, total = download.byte_range.start, download.byte_range.end, download.byte_range.total
        headers["Content-Range"] = f"bytes {start}-{end}/{total}"
        status_code = 206
    return StreamingResponse(iter([download.content]), status_code=status_code,
                             media_type=download.content_type, headers=headers)


@router.get(
    "/{file_id}/storage-info",
    response_model=ApiResponse[dict],
    summary="获取对象存储详情（head_object）",
)
async def get_file_storage_info_api(
    file_id: str,
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[dict]:
    if not db.access.principal.membership.is_tenant_admin:
        raise HTTPException(403, "仅租户管理员可诊断存储")
    try:
        info = await build_file_service(db).get_storage_info(file_id)
    except FileNotFound as error:
        raise HTTPException(status_code=404, detail=str(error)) from error
    except FileDeleted as error:
        raise HTTPException(status_code=410, detail=str(error)) from error
    return success_response(asdict(info))


@router.get(
    "/{file_id}",
    response_model=ApiResponse[FileDetailRead],
    summary="获取文件详情（元信息 + file_usages）",
)
async def get_file_detail(
    file_id: str,
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[FileDetailRead]:
    try:
        view, usages = await build_file_service(db).get_file(file_id)
    except FileNotFound as error:
        raise HTTPException(status_code=404, detail=str(error)) from error
    return success_response(await file_usage_detail(db, view, usages))


@router.patch(
    "/{file_id}",
    response_model=ApiResponse[FileRead],
    summary="更新文件元信息",
)
async def update_file_meta(
    file_id: str,
    body: FileUpdate,
    request_id: UUID | None = None,
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[FileRead]:
    changes = cast(FilePatch, body.model_dump(exclude_unset=True, exclude={"usage"}))
    if changes and not db.access.principal.membership.is_tenant_admin:
        raise HTTPException(403, "仅租户管理员可修改文件信息")
    usage = FileUsageUpdate(**body.usage.model_dump()) if body.usage is not None else None
    try:
        view = await update_file_metadata(db, file_id, changes, usage, request_id)
    except FileNotFound as error:
        raise HTTPException(status_code=404, detail=str(error)) from error
    except FileDeleted as error:
        raise HTTPException(status_code=410, detail=str(error)) from error
    return success_response(FileRead.model_validate(view))


@router.delete(
    "/{file_id}",
    response_model=ApiResponse[None],
    summary="申请删除文件",
    description="须登记本人清单并提交批号才能查回受理结果。旧版无版本的幂等空操作返回 meta.accepted=false。",
    responses={409: {"model": ApiResponse[None], "description": "文件仍在使用，长期参考仅在全部可见时列出使用对象和解除方法"}},
)
async def delete_file_api(
    file_id: str,
    project_id: str | None = Query(None, min_length=1, description="确认删除的唯一归属项目，省略时沿用全局核对"),
    confirmed_project_ids: list[str] | None = Query(None, description="全局核对多个归属时逐项提交已确认的全部项目编号"),
    confirmed_revision: str | None = Query(None, description="按项目归属删除时须提交详情返回的非空 deletion_revision"),
    batch_id: UUID | None = Query(None, description="固定本人清单的申请号，须同时提交原件核对版本"),
    batch_revision: str | None = Query(None, min_length=1, description="本人在批量清单确认的该原件版本，另须提交对应归属及历史确认"),
    confirmed_history: Literal["include"] | None = Query(None, description="额外核对后明确纳入此版本的历史影响，默认排除"),
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[None] | JSONResponse:
    if not db.access.principal.membership.is_tenant_admin:
        raise HTTPException(403, "仅租户管理员可删除文件")
    try:
        if batch_id is not None:
            accepted = await submit_batch_item(
                db, str(batch_id), file_id, project_id, batch_revision, confirmed_project_ids=confirmed_project_ids,
                confirmed_revision=confirmed_revision, include_history=confirmed_history == "include",
            )
            if not accepted:
                # 单件写入已由保存点回滚，正常结束外层事务才能保留拒绝回执。
                return JSONResponse(empty_response(code=409, message="请重新核对文件归属和使用").model_dump(), status_code=409)
            return empty_response()
        accepted = await request_file_deletion(
            db, file_id, project_id, confirmed_project_ids, confirmed_revision,
            include_history=confirmed_history == "include", batch_revision=batch_revision,
        )
        if not accepted:
            return empty_response(meta={"accepted": False})
    except FileNotFound as error:
        raise HTTPException(status_code=404, detail=str(error)) from error
    except FileConflict as error:
        raise HTTPException(status_code=409, detail=str(error)) from error
    return empty_response()


@router.delete(
    "/{file_id}/upload-retention", response_model=ApiResponse[None],
    responses={409: {"model": ApiResponse[None], "description": "本项目仍有其他用途，长期参考冲突列出使用对象和解除方法"}},
    operation_id="release_upload_retention", summary="显式清理画布上传保留关系",
)
async def release_upload_retention_api(
    file_id: str, project_id: str = Query(...), request_id: UUID | None = None,
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[None]:
    """仅清理指定项目的上传保留。本项目仍有实际使用时拒绝，保留原件及其他项目的用途。"""
    try:
        await release_retention(db, file_id, project_id, request_id)
    except FileNotFound as error:
        raise HTTPException(status_code=404, detail=str(error)) from error
    except FileDeleted as error:
        raise HTTPException(status_code=410, detail=str(error)) from error
    except FileConflict as error:
        raise HTTPException(status_code=409, detail=str(error)) from error
    return empty_response()


@router.put("/{file_id}/projects/{project_id}", response_model=ApiResponse[bool],
            operation_id="join_file_project", summary="加入项目，重放返回原请求是否新增归属，当前归属请查回执")
async def join_file_project_api(
    file_id: str, project_id: str, request_id: UUID, db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[bool]:
    """仅加入目标项目，不复制原件或原项目业务记录。"""
    return success_response(await join_file_project(db, file_id, project_id, str(request_id)))


@router.get("/{file_id}/projects", response_model=ApiResponse[dict[str, str]],
            operation_id="file_join_targets", summary="列出共享原件时可操作的项目")
async def file_join_targets_api(
    file_id: str, db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[dict[str, str]]:
    """返回项目 ID 与名称，预览不登记归属。"""
    return success_response(await file_join_targets(db, file_id))


@router.delete("/{file_id}/projects/{project_id}", response_model=ApiResponse[None],
               operation_id="remove_file_project", summary="仅移除指定项目的文件归属，保留原件",
               responses={409: {"description": "本项目仍有使用或保护尚未核清"}})
async def remove_file_project_api(
    file_id: str, project_id: str, request_id: UUID, db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[None]:
    try:
        await remove_file_project(db, file_id, project_id, str(request_id))
    except FileConflict as error:
        raise HTTPException(409, str(error)) from error
    return empty_response()


@router.get("/{file_id}/projects/{project_id}", response_model=ApiResponse[FileProjectResult],
            operation_id="file_project_result", summary="核实本人归属请求的原始结果和当前归属")
async def file_project_result_api(
    file_id: str, project_id: str, request_id: UUID, action: Literal["join", "remove"],
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[FileProjectResult]:
    result = await file_project_result(db, file_id, project_id, str(request_id), action)
    return success_response(FileProjectResult(**result))

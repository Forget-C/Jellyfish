"""Project CRUD。"""

from __future__ import annotations

from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile, status
from pydantic import ValidationError
from sqlalchemy.exc import IntegrityError

from app.api.tenant import get_tenant_db
from app.core.tenant_access import TenantAsyncSession
from app.services.studio.project_access import require_project, require_project_creation
from app.models.studio import Project
from app.models.types import ProjectVisualStyle
from app.schemas.common import ApiResponse, PaginatedData, created_response, empty_response, paginated_response, success_response
from app.schemas.studio.projects import (
    ProjectCreate,
    ProjectRead,
    ProjectStyleOptionsRead,
    ProjectUpdate,
    StyleOption,
)
from app.services.common import (
    create_and_refresh,
    entity_already_exists,
    ensure_not_exists,
)
from app.services.studio.project_settings import (
    build_project_style_options, remove_project, save_project, validate_project_style_combo,
)
from app.services.studio.project_listing import list_project_page, project_summaries

router = APIRouter()


@router.get(
    "/style-options",
    response_model=ApiResponse[ProjectStyleOptionsRead],
    summary="获取项目风格候选项",
)
async def get_project_style_options(
) -> ApiResponse[ProjectStyleOptionsRead]:
    mapping, defaults = build_project_style_options()
    data = ProjectStyleOptionsRead(
        visual_styles=[StyleOption(value=x.value, label=x.value) for x in ProjectVisualStyle],
        styles_by_visual_style={
            visual.value: [StyleOption(value=style.value, label=style.value) for style in styles]
            for visual, styles in mapping.items()
        },
        default_style_by_visual_style={visual.value: style.value for visual, style in defaults.items()},
    )
    return success_response(data)


@router.get(
    "",
    response_model=ApiResponse[PaginatedData[ProjectRead]],
    summary="项目列表（分页）",
)
async def list_projects(
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
    q: str | None = Query(None, description="关键字，过滤 name/description"),
    stage: Literal["edit_raw", "canvas", "draft", "pending"] | None = Query(None, description="按项目事实筛选"),
    order: str | None = Query(None, description="排序字段，支持 chapter_count（章节数量）"),
    is_desc: bool = Query(False, description="是否倒序"),
    page: int = Query(1, ge=1),
    page_size: int = Query(10, ge=1, le=100),
) -> ApiResponse[PaginatedData[ProjectRead]]:
    items, total = await list_project_page(
        db, q=q, order=order, is_desc=is_desc, stage=stage,
        page=page, page_size=page_size,
    )
    return paginated_response(await project_summaries(db, items), page=page, page_size=page_size, total=total)


@router.post(
    "",
    response_model=ApiResponse[ProjectRead],
    status_code=status.HTTP_201_CREATED,
    summary="创建项目",
)
async def create_project(
    body: ProjectCreate,
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[ProjectRead]:
    await require_project_creation(db)
    await ensure_not_exists(
        db,
        Project,
        body.id,
        detail=entity_already_exists("Project"),
    )
    try:
        validate_project_style_combo(visual_style=body.visual_style, style=body.style)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    try:
        obj = await create_and_refresh(db, Project(**body.model_dump(), draft_instance_id=uuid4().hex))
    except IntegrityError as exc:
        # 全局主键冲突也只返回通用冲突，不暴露已有项目的内容和归属。
        if "UNIQUE constraint failed: projects.id" in str(exc.orig) or exc.orig.args[0] == 1062:
            raise HTTPException(400, entity_already_exists("Project")) from exc
        raise
    return created_response(ProjectRead.model_validate(obj))


@router.get(
    "/{project_id}",
    response_model=ApiResponse[ProjectRead],
    summary="获取项目",
)
async def get_project(
    project_id: str,
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[ProjectRead]:
    obj = await require_project(db, project_id, "read")
    return success_response((await project_summaries(db, [obj]))[0])


@router.patch(
    "/{project_id}",
    response_model=ApiResponse[ProjectRead],
    summary="更新项目",
)
async def update_project(
    project_id: str,
    body: ProjectUpdate,
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[ProjectRead]:
    return success_response(ProjectRead.model_validate(await save_project(db, project_id, body)))


@router.patch(
    "/{project_id}/cover-upload",
    response_model=ApiResponse[ProjectRead],
    summary="上传项目封面并保存项目设置",
)
async def update_project_with_cover_upload(
    project_id: str,
    file: UploadFile = File(...),
    settings: str = Form("{}", description="ProjectUpdate 的 JSON，封面由上传文件提供"),
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[ProjectRead]:
    """在单次保存中提交图片和其他项目字段。"""
    try:
        body = ProjectUpdate.model_validate_json(settings)
    except ValidationError as exc:
        raise HTTPException(422, "项目设置格式无效") from exc
    if "cover_file_id" in body.model_fields_set:
        raise HTTPException(422, "上传封面时请省略 cover_file_id")
    return success_response(ProjectRead.model_validate(await save_project(db, project_id, body, file)))


@router.delete(
    "/{project_id}",
    response_model=ApiResponse[None],
    summary="删除项目",
)
async def delete_project(
    project_id: str,
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[None]:
    await remove_project(db, project_id)
    return empty_response()

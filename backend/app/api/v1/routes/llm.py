"""LLM 相关基础配置的 CRUD 接口：Provider / Model / ModelSettings。"""

from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.core.contracts.model_capabilities import (
    ModelCapabilityVerificationRead,
    ModelCapabilityVerificationRequest,
)

from app.services.llm.provider_test_call import resolve_test_config, submit_test_call
from app.api.tenant import get_tenant_db
from app.core.tenant_access import TenantAsyncSession
from app.models.llm import ModelCategoryKey
from app.schemas.common import ApiResponse, PaginatedData, created_response, empty_response, success_response
from app.schemas.llm import (
    ImageGenerationOptionsRead,
    MediaModelDefaultsRead,
    ModelCreate,
    ModelRead,
    ModelSettingsRead,
    ModelSettingsUpdate,
    ModelUpdate,
    ProviderCreate,
    ProviderCredentialsRead,
    ProviderRead,
    ProviderModelCatalogRead,
    ProviderModelImportRequest,
    ProviderModelImportResult,
    ProviderSupportedRead,
    ProviderTestCall,
    ProviderTestResult,
    VideoGenerationOptionsRead,
    ProviderUpdate,
)
from app.services.llm.capability_verification import list_verifications, verify_capability
from app.services.llm.manage import (
    create_model as create_model_service,
    create_provider as create_provider_service,
    delete_model as delete_model_service,
    delete_provider as delete_provider_service,
    get_model as get_model_service,
    read_model_settings,
    get_provider as get_provider_service,
    get_image_generation_options as get_image_generation_options_service,
    get_local_media_model_defaults as get_local_media_model_defaults_service,
    get_provider_model_catalog as get_provider_model_catalog_service,
    get_video_generation_options as get_video_generation_options_service,
    list_supported_providers as list_supported_providers_service,
    list_models_paginated,
    list_providers_paginated,
    read_model,
    update_model as update_model_service,
    update_model_settings as update_model_settings_service,
    update_provider as update_provider_service,
    import_provider_models as import_provider_models_service,
)

router = APIRouter()

# 列表排序允许的字段（避免注入）
PROVIDER_ORDER_FIELDS = {"name", "created_at", "updated_at"}
MODEL_ORDER_FIELDS = {"name", "category", "created_at", "updated_at"}
DEFAULT_PAGE_SIZE = 10
MAX_PAGE_SIZE = 100


async def _admin_db(db: TenantAsyncSession = Depends(get_tenant_db, scope="function")) -> TenantAsyncSession:
    """配置和验证可能使用已有密钥，须先核实当前租户管理员资格。"""
    if not db.access.principal.membership.is_tenant_admin:
        raise HTTPException(403, "仅限租户管理员管理模型和供应商")
    return db


# ---------- Provider ----------


@router.get(
    "/providers",
    response_model=ApiResponse[PaginatedData[ProviderRead]],
    summary="列出模型供应商（分页）",
)
async def list_providers(
    db: TenantAsyncSession = Depends(_admin_db, scope="function"),
    q: str | None = Query(None, description="关键字，过滤 name/description"),
    order: str | None = Query(None, description="排序字段：name, created_at, updated_at"),
    is_desc: bool = Query(False, description="是否倒序"),
    page: int = Query(1, ge=1, description="页码"),
    page_size: int = Query(DEFAULT_PAGE_SIZE, ge=1, le=MAX_PAGE_SIZE, description="每页条数"),
) -> ApiResponse[PaginatedData[ProviderRead]]:
    return await list_providers_paginated(
        db,
        q=q,
        order=order,
        is_desc=is_desc,
        page=page,
        page_size=page_size,
        allow_fields=PROVIDER_ORDER_FIELDS,
    )


@router.get(
    "/providers/supported",
    dependencies=[Depends(_admin_db, scope="function")],
    response_model=ApiResponse[list[ProviderSupportedRead]],
    summary="列出系统支持的供应商能力",
)
async def list_supported_providers(
    category: ModelCategoryKey | None = Query(None, description="按模型类别过滤：text/image/video"),
) -> ApiResponse[list[ProviderSupportedRead]]:
    items = list_supported_providers_service(category=category)
    return success_response(items)


@router.get(
    "/providers/{provider_id}/models/catalog",
    response_model=ApiResponse[ProviderModelCatalogRead],
    summary="刷新供应商可导入模型列表",
)
async def get_provider_model_catalog(
    provider_id: str,
    db: TenantAsyncSession = Depends(_admin_db, scope="function"),
) -> ApiResponse[ProviderModelCatalogRead]:
    """由后端使用 Provider 密钥刷新目录，避免向浏览器暴露密钥。"""
    data = await get_provider_model_catalog_service(db, provider_id=provider_id)
    return success_response(data)


@router.get(
    "/providers/{provider_id}/models/catalog/defaults",
    response_model=ApiResponse[MediaModelDefaultsRead],
    summary="读取媒体型号的本地预设与接入能力",
)
async def get_local_media_model_defaults(
    provider_id: str,
    category: Literal["image", "video"],
    name: str = Query(..., min_length=1, max_length=255),
    db: TenantAsyncSession = Depends(_admin_db, scope="function"),
) -> ApiResponse[MediaModelDefaultsRead]:
    data = await get_local_media_model_defaults_service(
        db, provider_id=provider_id, name=name.strip(), category=ModelCategoryKey(category),
    )
    return success_response(data)


@router.post("/providers/{provider_id}/test-call", response_model=ApiResponse[ProviderTestResult],
             summary="发起一次可能产生费用的供应商测试调用")
async def test_provider_call(provider_id: str, body: ProviderTestCall, db: TenantAsyncSession = Depends(_admin_db, scope="function")):
    provider = await get_provider_service(db, provider_id=provider_id)
    cfg = resolve_test_config(provider, body)
    await db.rollback()  # 只读事务在付费网络请求前结束。
    return success_response(await submit_test_call(cfg, body))


@router.post(
    "/providers/{provider_id}/models/import",
    response_model=ApiResponse[ProviderModelImportResult],
    summary="导入已选择的供应商模型",
)
async def import_provider_models(
    provider_id: str,
    body: ProviderModelImportRequest,
    db: TenantAsyncSession = Depends(_admin_db, scope="function"),
) -> ApiResponse[ProviderModelImportResult]:
    """批量写入用户选中的目录模型，并返回创建与跳过项。"""
    data = await import_provider_models_service(db, provider_id=provider_id, candidates=body.models)
    return success_response(data)


@router.get(
    "/image-generation-options",
    response_model=ApiResponse[ImageGenerationOptionsRead],
    summary="获取当前默认图片模型的关键帧规格选项",
)
async def get_image_generation_options(
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[ImageGenerationOptionsRead]:
    data = await get_image_generation_options_service(db)
    return success_response(data)


@router.get(
    "/video-generation-options",
    response_model=ApiResponse[VideoGenerationOptionsRead],
    summary="获取当前默认视频模型的动态比例选项",
)
async def get_video_generation_options(
    model_id: str | None = None,
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[VideoGenerationOptionsRead]:
    data = await get_video_generation_options_service(db, model_id=model_id)
    return success_response(data)


@router.post(
    "/providers",
    response_model=ApiResponse[ProviderRead],
    status_code=status.HTTP_201_CREATED,
    summary="创建模型供应商",
)
async def create_provider(
    body: ProviderCreate,
    db: TenantAsyncSession = Depends(_admin_db, scope="function"),
) -> ApiResponse[ProviderRead]:
    provider = await create_provider_service(db, body=body)
    return created_response(ProviderRead.model_validate(provider))


@router.get(
    "/providers/{provider_id}/credentials",
    response_model=ApiResponse[ProviderCredentialsRead],
    summary="获取供应商编辑凭据",
)
async def get_provider_credentials(
    provider_id: str,
    db: TenantAsyncSession = Depends(_admin_db, scope="function"),
) -> ApiResponse[ProviderCredentialsRead]:
    """仅在编辑供应商时按需返回密钥，避免列表和普通详情接口泄露凭据。"""
    provider = await get_provider_service(db, provider_id=provider_id)
    return success_response(
        ProviderCredentialsRead(api_key=provider.api_key or "", api_secret=provider.api_secret or "")
    )


@router.get(
    "/providers/{provider_id}",
    response_model=ApiResponse[ProviderRead],
    summary="获取单个模型供应商",
)
async def get_provider(
    provider_id: str,
    db: TenantAsyncSession = Depends(_admin_db, scope="function"),
) -> ApiResponse[ProviderRead]:
    provider = await get_provider_service(db, provider_id=provider_id)
    return success_response(ProviderRead.model_validate(provider))


@router.patch(
    "/providers/{provider_id}",
    response_model=ApiResponse[ProviderRead],
    summary="更新模型供应商",
)
async def update_provider(
    provider_id: str,
    body: ProviderUpdate,
    db: TenantAsyncSession = Depends(_admin_db, scope="function"),
) -> ApiResponse[ProviderRead]:
    provider = await update_provider_service(db, provider_id=provider_id, body=body)
    return success_response(ProviderRead.model_validate(provider))


@router.delete(
    "/providers/{provider_id}",
    response_model=ApiResponse[None],
    status_code=status.HTTP_200_OK,
    summary="删除模型供应商",
)
async def delete_provider(
    provider_id: str,
    db: TenantAsyncSession = Depends(_admin_db, scope="function"),
) -> ApiResponse[None]:
    await delete_provider_service(db, provider_id=provider_id)
    return empty_response()


# ---------- Model ----------


@router.get(
    "/models",
    response_model=ApiResponse[PaginatedData[ModelRead]],
    summary="列出模型（分页）",
)
async def list_models(
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
    provider_id: str | None = Query(None, description="按供应商过滤"),
    category: ModelCategoryKey | None = Query(None, description="按模型类别过滤"),
    q: str | None = Query(None, description="关键字，过滤 name/description"),
    order: str | None = Query(None, description="排序字段：name, category, created_at, updated_at"),
    is_desc: bool = Query(False, description="是否倒序"),
    page: int = Query(1, ge=1, description="页码"),
    page_size: int = Query(DEFAULT_PAGE_SIZE, ge=1, le=MAX_PAGE_SIZE, description="每页条数"),
) -> ApiResponse[PaginatedData[ModelRead]]:
    return await list_models_paginated(
        db,
        provider_id=provider_id,
        category=category,
        q=q,
        order=order,
        is_desc=is_desc,
        page=page,
        page_size=page_size,
        allow_fields=MODEL_ORDER_FIELDS,
    )


@router.post(
    "/models",
    response_model=ApiResponse[ModelRead],
    status_code=status.HTTP_201_CREATED,
    summary="创建模型",
)
async def create_model(
    body: ModelCreate,
    db: TenantAsyncSession = Depends(_admin_db, scope="function"),
) -> ApiResponse[ModelRead]:
    model = await create_model_service(db, body=body)
    return created_response(await read_model(db, model))


@router.get(
    "/models/{model_id}",
    response_model=ApiResponse[ModelRead],
    summary="获取单个模型",
)
async def get_model(
    model_id: str,
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[ModelRead]:
    model = await get_model_service(db, model_id=model_id)
    return success_response(await read_model(db, model))


@router.get(
    "/models/{model_id}/capability-verifications",
    response_model=ApiResponse[list[ModelCapabilityVerificationRead]],
    summary="读取模型能力验证历史",
)
async def get_model_capability_verifications(
    model_id: str, db: TenantAsyncSession = Depends(get_tenant_db, scope="function"), current_tool_only: bool = False,
) -> ApiResponse[list[ModelCapabilityVerificationRead]]:
    admin = db.access.principal.membership.is_tenant_admin
    if not admin and not current_tool_only:
        raise HTTPException(403, "仅限租户管理员查看验证历史")
    model = await get_model_service(db, model_id=model_id)
    if not admin:
        # 分镜准入要区分未验证和明确失败，但不需要接入地址或凭据所在的配置。
        await read_model(db, model)
    checks = await list_verifications(db, model, current_tool_only=current_tool_only)
    if not admin:
        for check in checks:
            check.id = check.provider_id = check.provider_name = check.endpoint = ""
    return success_response(checks)


@router.post(
    "/models/{model_id}/capability-verifications",
    response_model=ApiResponse[ModelCapabilityVerificationRead],
    summary="验证已保存模型的单项能力",
)
async def verify_model_capability(
    model_id: str, body: ModelCapabilityVerificationRequest, db: TenantAsyncSession = Depends(_admin_db, scope="function"),
) -> ApiResponse[ModelCapabilityVerificationRead]:
    model = await get_model_service(db, model_id=model_id)
    return success_response(await verify_capability(db, model, body.capability))


@router.patch(
    "/models/{model_id}",
    response_model=ApiResponse[ModelRead],
    summary="更新模型",
)
async def update_model(
    model_id: str,
    body: ModelUpdate,
    db: TenantAsyncSession = Depends(_admin_db, scope="function"),
) -> ApiResponse[ModelRead]:
    model = await update_model_service(db, model_id=model_id, body=body)
    return success_response(await read_model(db, model))


@router.delete(
    "/models/{model_id}",
    response_model=ApiResponse[None],
    status_code=status.HTTP_200_OK,
    summary="删除模型",
)
async def delete_model(
    model_id: str,
    db: TenantAsyncSession = Depends(_admin_db, scope="function"),
) -> ApiResponse[None]:
    await delete_model_service(db, model_id=model_id)
    return empty_response()


# ---------- ModelSettings（每租户一行） ----------


@router.get(
    "/model-settings",
    response_model=ApiResponse[ModelSettingsRead],
    summary="获取当前成员可见的租户模型设置",
)
async def get_model_settings(
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[ModelSettingsRead]:
    return success_response(await read_model_settings(db))


@router.put(
    "/model-settings",
    response_model=ApiResponse[ModelSettingsRead],
    summary="更新当前租户的模型设置（仅租户管理员）",
)
async def update_model_settings(
    body: ModelSettingsUpdate,
    db: TenantAsyncSession = Depends(_admin_db, scope="function"),
) -> ApiResponse[ModelSettingsRead]:
    settings = await update_model_settings_service(db, body=body)
    return success_response(ModelSettingsRead.model_validate(settings))

"""LLM 管理服务：Provider / Model / ModelSettings 的查询与 CRUD。"""

from __future__ import annotations

from uuid import uuid4

import httpx
from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.services.llm.provider_test_call import TEST_CATEGORIES, PROMPTS
from app.services.llm.settings_lock import ensure_model_settings
from app.api.utils import apply_keyword_filter, apply_order, paginate
from app.models.llm import Model, ModelCategoryKey, ModelSettings, Provider, ProviderStatus
from app.core.tenant_access import TenantAsyncSession
from app.core.integrations.image_capabilities import (
    DEFAULT_VIDEO_REFERENCE_RATIO_SIZE_MAP,
    resolve_image_capability,
)
from app.core.integrations.video_capabilities import resolve_default_ratio, resolve_video_capability
from app.core.contracts.model_catalog import ProviderModelCandidate
from app.core.contracts.model_provider import ModelProviderConfig, ModelProviderConfigurationError
from app.core.integrations.model_provider_registry import has_remote_model_catalog, list_provider_models, local_catalog_profile
from app.schemas.common import ApiResponse, PaginatedData, paginated_response
from app.schemas.llm import (
    ImageGenerationOptionsRead,
    MediaModelDefaultsRead,
    ModelCreate,
    ModelRead,
    ModelSettingsRead,
    ModelSettingsUpdate,
    ModelUpdate,
    ProviderCreate,
    ProviderRead,
    ProviderModelCatalogRead,
    ProviderModelImportResult,
    ProviderSupportedRead,
    VideoGenerationOptionsRead,
    ProviderUpdate,
)
from app.services.llm.provider_registry import (
    get_provider_spec,
    is_provider_category_supported,
    list_registered_providers,
)
from app.core.integrations.model_capabilities import describe_media_adapter, model_profile
from app.services.llm.model_capabilities import model_operation_capabilities
from app.bootstrap import bootstrap_all_registries
from app.services.llm.provider_resolver import resolve_provider_config_from_provider
from app.services.common import (
    delete_if_exists,
    entity_already_exists,
    entity_not_found,
    ensure_not_exists,
    flush_and_refresh,
    get_or_404,
    patch_model,
    require_entity,
)


async def list_providers_paginated(
    db: AsyncSession,
    *,
    q: str | None,
    order: str | None,
    is_desc: bool,
    page: int,
    page_size: int,
    allow_fields: set[str],
) -> ApiResponse[PaginatedData[ProviderRead]]:
    """分页查询供应商。"""
    stmt = select(Provider)
    stmt = apply_keyword_filter(stmt, q=q, fields=[Provider.name, Provider.description])
    stmt = apply_order(
        stmt,
        model=Provider,
        order=order,
        is_desc=is_desc,
        allow_fields=allow_fields,
        default="created_at",
    )
    items, total = await paginate(db, stmt=stmt, page=page, page_size=page_size)
    return paginated_response(
        [ProviderRead.model_validate(x) for x in items],
        page=page,
        page_size=page_size,
        total=total,
    )


async def create_provider(
    db: AsyncSession,
    *,
    body: ProviderCreate,
) -> Provider:
    """创建供应商。"""
    await ensure_not_exists(
        db,
        Provider,
        body.id,
        detail=entity_already_exists("Provider"),
        status_code=400,
    )
    bootstrap_all_registries()
    if body.provider_key not in {spec.key for spec in list_registered_providers()}:
        raise HTTPException(422, "Unsupported provider_key")
    provider = Provider(
        provider_key=body.provider_key,
        id=body.id,
        name=body.name,
        base_url=body.base_url,
        image_base_url=body.image_base_url,
        video_base_url=body.video_base_url,
        api_key=body.api_key,
        api_secret=body.api_secret,
        description=body.description,
        status=body.status,
        created_by=body.created_by,
    )
    db.add(provider)
    return await _save_provider(db, provider)


async def _save_provider(db: AsyncSession, provider: Provider) -> Provider:
    try:
        return await flush_and_refresh(db, provider)
    except IntegrityError as exc:
        reason = str(exc.orig)
        if "uq_provider_config_name" in reason or "providers.provider_key, providers.name" in reason:
            raise HTTPException(409, "Provider configuration name already exists") from exc
        raise


async def get_provider(
    db: AsyncSession,
    *,
    provider_id: str,
) -> Provider:
    """获取供应商。"""
    return await get_or_404(db, Provider, provider_id, detail=entity_not_found("Provider"))


async def update_provider(
    db: AsyncSession,
    *,
    provider_id: str,
    body: ProviderUpdate,
) -> Provider:
    """更新供应商。"""
    provider = await get_or_404(db, Provider, provider_id, detail=entity_not_found("Provider"))
    patch_model(provider, body.model_dump(exclude_unset=True))
    return await _save_provider(db, provider)


async def delete_provider(
    db: AsyncSession,
    *,
    provider_id: str,
) -> None:
    """删除供应商。"""
    await delete_if_exists(db, Provider, provider_id)


async def get_provider_model_catalog(
    db: AsyncSession,
    *,
    provider_id: str,
) -> ProviderModelCatalogRead:
    """刷新指定 Provider 的可导入模型目录，密钥仅用于后端出站请求。"""
    provider = await get_or_404(db, Provider, provider_id, detail=entity_not_found("Provider"))
    bootstrap_all_registries()
    provider_key = provider.provider_key
    spec = get_provider_spec(provider_key)
    # 使用一个已支持类别触发统一的状态和密钥校验；目录请求始终走通用 Base URL。
    resolved = resolve_provider_config_from_provider(
        provider=provider,
        category=spec.supported_categories[0],
    )
    try:
        catalog = await list_provider_models(
            ModelProviderConfig(
                provider=resolved.provider_key,
                api_key=resolved.api_key,
                base_url=(provider.base_url or "").strip() or spec.default_base_url,
            ),
            client_factory=lambda: httpx.AsyncClient(timeout=15.0),
        )
    except ModelProviderConfigurationError as exc:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc
    return ProviderModelCatalogRead(
        provider_id=provider.id,
        provider_key=catalog.provider_key,
        source=catalog.source,
        models=catalog.models,
    )


async def get_local_media_model_defaults(
    db: AsyncSession, *, provider_id: str, name: str, category: ModelCategoryKey,
) -> MediaModelDefaultsRead:
    """Return local model settings and adapter support without using provider credentials."""
    provider = await get_or_404(db, Provider, provider_id, detail=entity_not_found("Provider"))
    _ensure_provider_supports_category(provider=provider, category=category)
    return MediaModelDefaultsRead(
        capability_profile=local_catalog_profile(provider.provider_key, name, category),
        adapter_capabilities=describe_media_adapter(provider.provider_key, name, category),
    )


async def import_provider_models(
    db: AsyncSession,
    *,
    provider_id: str,
    candidates: list[ProviderModelCandidate],
) -> ProviderModelImportResult:
    """将用户从目录中选中的模型写入数据库；同 Provider、名称、类别的重复项跳过。"""
    provider = await get_or_404(db, Provider, provider_id, detail=entity_not_found("Provider"))
    existing_rows = (
        await db.execute(select(Model.name, Model.category).where(Model.provider_id == provider.id))
    ).all()
    existing = {(str(name), category.value if isinstance(category, ModelCategoryKey) else str(category)) for name, category in existing_rows}
    created: list[ModelRead] = []
    skipped: list[ProviderModelCandidate] = []
    for candidate in candidates:
        category_value = candidate.category.value
        if (candidate.name, category_value) in existing:
            skipped.append(candidate)
            continue
        _ensure_provider_supports_category(provider=provider, category=candidate.category)
        profile = candidate.capability_profile
        if candidate.category in (ModelCategoryKey.image, ModelCategoryKey.video):
            profile = local_catalog_profile(provider.provider_key, candidate.name, candidate.category, profile)
        model = Model(
            id=uuid4().hex,
            name=candidate.name,
            category=candidate.category,
            provider_id=provider.id,
            params=candidate.params,
            capability_profile=profile.model_dump(exclude_unset=True) if profile else None,
            description=candidate.description,
            created_by="model_catalog",
        )
        db.add(model)
        await db.flush()
        await db.refresh(model)
        created.append(_model_read(model, provider, db.access.principal.membership.is_tenant_admin))
        existing.add((candidate.name, category_value))
    return ProviderModelImportResult(created=created, skipped=skipped)


async def list_models_paginated(
    db: TenantAsyncSession,
    *,
    provider_id: str | None,
    category: ModelCategoryKey | None,
    q: str | None,
    order: str | None,
    is_desc: bool,
    page: int,
    page_size: int,
    allow_fields: set[str],
) -> ApiResponse[PaginatedData[ModelRead]]:
    """分页查询模型。"""
    admin = db.access.principal.membership.is_tenant_admin
    stmt = select(Model).options(selectinload(Model.provider))
    if not admin:
        stmt = stmt.join(Model.provider).where(Provider.status != ProviderStatus.disabled)
    if provider_id is not None:
        stmt = stmt.where(Model.provider_id == provider_id)
    if category is not None:
        stmt = stmt.where(Model.category == category)
    stmt = apply_keyword_filter(stmt, q=q, fields=[Model.name, Model.description] if admin else [Model.name])
    stmt = apply_order(
        stmt,
        model=Model,
        order=order,
        is_desc=is_desc,
        allow_fields=allow_fields,
        default="created_at",
    )
    items, total = await paginate(db, stmt=stmt, page=page, page_size=page_size)
    return paginated_response(
        [_model_read(model, model.provider, admin) for model in items],
        page=page,
        page_size=page_size,
        total=total,
    )


async def create_model(
    db: AsyncSession,
    *,
    body: ModelCreate,
) -> Model:
    """创建模型。"""
    await ensure_not_exists(
        db,
        Model,
        body.id,
        detail=entity_already_exists("Model"),
        status_code=400,
    )
    provider = await require_entity(
        db,
        Provider,
        body.provider_id,
        detail=entity_not_found("Provider"),
        status_code=400,
    )
    _ensure_provider_supports_category(provider=provider, category=body.category)
    profile = body.capability_profile
    if body.category == ModelCategoryKey.video:
        profile = local_catalog_profile(provider.provider_key, body.name, body.category, profile)
    model = Model(
        id=body.id,
        name=body.name,
        category=body.category,
        provider_id=body.provider_id,
        params=body.params,
        capability_profile=profile.model_dump(exclude_unset=True) if profile else None,
        description=body.description,
        created_by=body.created_by,
    )
    db.add(model)
    return await flush_and_refresh(db, model)


async def get_model(
    db: AsyncSession,
    *,
    model_id: str,
) -> Model:
    """获取模型。"""
    return await get_or_404(db, Model, model_id, detail=entity_not_found("Model"))


async def read_model(db: TenantAsyncSession, model: Model) -> ModelRead:
    """Return model management data using the current provider configuration."""
    provider = await get_or_404(db, Provider, model.provider_id, detail=entity_not_found("Provider"))
    return _model_read(model, provider, db.access.principal.membership.is_tenant_admin)


def _model_read(model: Model, provider: Provider, admin: bool) -> ModelRead:
    """创作端仅使用名称、类别和能力，不能读取管理参数和自由填写的配置说明。"""
    if not admin and provider.status == ProviderStatus.disabled:
        raise HTTPException(404, entity_not_found("Model"))
    data = ModelRead.model_validate(model)
    if not admin:
        data.params = {}
        data.created_by = data.description = data.provider_id = ""
    data.capability_profile = model_profile(provider.provider_key, model.name, model.category, data.capability_profile)
    operation = {"image": "image_generation", "video": "video_generation"}.get(model.category, "chat")
    effective = model_operation_capabilities(model, provider, operation, data.capability_profile)
    data.effective_capabilities = effective.features
    data.effective_image_modes = effective.image_modes
    data.effective_video_modes = effective.video_modes
    data.storyboard_inspection_capabilities = model_operation_capabilities(
        model, provider, "storyboard_inspection", data.capability_profile,
    ).features
    return data


async def update_model(
    db: AsyncSession,
    *,
    model_id: str,
    body: ModelUpdate,
) -> Model:
    """更新模型。"""
    model = await get_or_404(db, Model, model_id, detail=entity_not_found("Model"))
    update_data = body.model_dump(exclude_unset=True)
    if "provider_id" in update_data:
        await require_entity(
            db,
            Provider,
            update_data["provider_id"],
            detail=entity_not_found("Provider"),
            status_code=400,
        )
    target_category = update_data.get("category", model.category)
    target_provider_id = update_data.get("provider_id", model.provider_id)
    target_provider = await require_entity(
        db,
        Provider,
        target_provider_id,
        detail=entity_not_found("Provider"),
        status_code=400,
    )
    _ensure_provider_supports_category(provider=target_provider, category=target_category)
    patch_model(model, update_data)
    return await flush_and_refresh(db, model)


async def delete_model(
    db: AsyncSession,
    *,
    model_id: str,
) -> None:
    """删除模型。"""
    await delete_if_exists(db, Model, model_id)


async def get_or_create_settings(
    db: AsyncSession,
) -> ModelSettings:
    """获取或创建本租户设置。"""
    return await ensure_model_settings(db)


async def get_model_settings(
    db: AsyncSession,
) -> ModelSettings:
    """获取租户模型设置。"""
    return await get_or_create_settings(db)


async def read_model_settings(db: TenantAsyncSession) -> ModelSettingsRead:
    """成员不取得停用的默认项，也不读取管理员保存的运行参数。"""
    settings = await get_or_create_settings(db)
    if db.access.principal.membership.is_tenant_admin:
        return ModelSettingsRead.model_validate(settings)
    defaults = {name: getattr(settings, name) for name in (
        "default_text_model_id", "default_image_model_id", "default_video_model_id", "default_check_model_id",
    )}
    available = set(await db.scalars(select(Model.id).join(Model.provider).where(
        Model.id.in_(defaults.values()), Provider.status != ProviderStatus.disabled,
    )))
    return ModelSettingsRead(id=settings.id, **{key: value for key, value in defaults.items() if value in available})


async def update_model_settings(
    db: AsyncSession,
    *,
    body: ModelSettingsUpdate,
) -> ModelSettings:
    """部分更新租户模型设置，保留请求中未出现的模态默认模型。

    前端会按 text、image、video 分别提交默认模型字段。必须只写入显式
    提交的字段，避免 Pydantic 的 ``None`` 默认值清空其他模态的已配置模型。
    """
    settings = await get_or_create_settings(db)
    for model_id, category in (
        (body.default_text_model_id, ModelCategoryKey.text),
        (body.default_check_model_id, ModelCategoryKey.text),
        (body.default_image_model_id, ModelCategoryKey.image),
        (body.default_video_model_id, ModelCategoryKey.video),
    ):
        if model_id is not None:
            model = await db.get(Model, model_id)
            if model is None or model.category != category:
                raise HTTPException(422, "请选择当前租户下匹配类型的模型")
    patch_model(settings, body.model_dump(exclude_unset=True))
    return await flush_and_refresh(db, settings)


async def get_video_generation_options(
    db: AsyncSession,
    *,
    model_id: str | None = None,
) -> VideoGenerationOptionsRead:
    """返回指定视频模型（未指定时为默认模型）的能力选项。"""
    settings = await get_or_create_settings(db)
    resolved_model_id = model_id or settings.default_video_model_id
    if not resolved_model_id:
        return VideoGenerationOptionsRead(
            provider="",
            model_id="",
            model_name="",
            allowed_ratios=["16:9"],
            default_ratio="16:9",
            supports_subject_image_reference=False,
            supports_subject_video_reference=False,
            supports_subject_reference_with_frame_reference=False,
        )

    model = await get_or_404(db, Model, resolved_model_id, detail=entity_not_found("Model"))
    provider = await get_or_404(db, Provider, model.provider_id, detail=entity_not_found("Provider"))
    if provider.status == ProviderStatus.disabled:
        raise HTTPException(404, entity_not_found("Model"))
    provider_key = provider.provider_key
    capability = resolve_video_capability(provider=provider_key, model=model.name)
    allowed_ratios = sorted(capability.allowed_ratios or {"16:9"})
    default_ratio = resolve_default_ratio(provider=provider_key, model=model.name) or allowed_ratios[0]
    if default_ratio not in allowed_ratios:
        allowed_ratios = sorted({*allowed_ratios, default_ratio})

    return VideoGenerationOptionsRead(
        provider=provider_key,
        model_id=model.id,
        model_name=model.name,
        allowed_ratios=allowed_ratios,
        default_ratio=default_ratio,
        video_modes=model_operation_capabilities(model, provider, "video_generation").video_modes,
        video_default_outputs=capability.default_outputs(),
        supports_subject_image_reference=capability.supports_subject_image_reference,
        supports_subject_video_reference=capability.supports_subject_video_reference,
        supports_subject_reference_with_frame_reference=capability.supports_subject_reference_with_frame_reference,
        max_subjects=capability.max_subjects,
        max_images_per_subject=capability.max_images_per_subject,
        max_videos_per_subject=capability.max_videos_per_subject,
        max_media_per_subject=capability.max_media_per_subject,
        max_total_subject_videos=capability.max_total_subject_videos,
    )


async def get_image_generation_options(
    db: AsyncSession,
) -> ImageGenerationOptionsRead:
    """返回当前默认图片模型对应的关键帧比例/像素规格选项。"""
    settings = await get_or_create_settings(db)
    model_id = settings.default_image_model_id
    if not model_id:
        return ImageGenerationOptionsRead(
            provider="",
            model_id="",
            model_name="",
            supported_ratios=sorted(DEFAULT_VIDEO_REFERENCE_RATIO_SIZE_MAP.keys()),
            default_resolution_profile="standard",
            ratio_size_profiles=DEFAULT_VIDEO_REFERENCE_RATIO_SIZE_MAP,
        )

    model = await get_or_404(db, Model, model_id, detail=entity_not_found("Model"))
    provider = await get_or_404(db, Provider, model.provider_id, detail=entity_not_found("Provider"))
    if provider.status == ProviderStatus.disabled:
        raise HTTPException(404, entity_not_found("Model"))
    provider_key = provider.provider_key
    capability = resolve_image_capability(provider=provider_key, model=model.name)
    ratio_size_profiles = capability.ratio_size_profiles or DEFAULT_VIDEO_REFERENCE_RATIO_SIZE_MAP
    supported_ratios = sorted(capability.supported_ratios or ratio_size_profiles.keys())

    operation = model_operation_capabilities(model, provider, "image_generation")
    available = operation.features.remote_task or operation.features.direct_result
    return ImageGenerationOptionsRead(
        effective_image_modes=operation.image_modes if available else {},
        provider=provider_key,
        model_id=model.id,
        model_name=model.name,
        supported_ratios=supported_ratios,
        default_resolution_profile=capability.default_resolution_profile or "standard",
        ratio_size_profiles=ratio_size_profiles,
    )


def list_supported_providers(*, category: ModelCategoryKey | None) -> list[ProviderSupportedRead]:
    # 防御性初始化：保证在非应用生命周期上下文（如单测）下也可返回内置清单。
    bootstrap_all_registries()
    specs = list_registered_providers(category=category)
    return [
        ProviderSupportedRead(
            key=spec.key,
            display_name=spec.display_name,
            test_prompts={c: PROMPTS[c] for c in TEST_CATEGORIES.get(spec.key, {}) if c in spec.supported_categories},
            capability_defaults={c: model_profile(spec.key, "", c, for_creation=True) for c in spec.supported_categories},
            live_model_catalog=has_remote_model_catalog(spec.key),
            aliases=list(spec.aliases),
            supported_categories=list(spec.supported_categories),
            default_base_url=spec.default_base_url,
            requires_api_key=spec.requires_api_key,
            requires_api_secret=spec.requires_api_secret,
            is_experimental=spec.is_experimental,
        )
        for spec in specs
    ]


def _ensure_provider_supports_category(*, provider: Provider, category: ModelCategoryKey | str) -> None:
    bootstrap_all_registries()
    normalized_category = (
        category
        if isinstance(category, ModelCategoryKey)
        else ModelCategoryKey((str(category or "")).strip().lower())
    )
    provider_key = provider.provider_key
    if not is_provider_category_supported(provider_key, normalized_category):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Provider {provider.name!r} does not support category={normalized_category.value}",
        )

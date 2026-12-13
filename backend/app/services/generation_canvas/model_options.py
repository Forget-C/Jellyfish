"""Selectable models are shared by the free and scene canvas editors."""

from base64 import urlsafe_b64decode, urlsafe_b64encode
import json

from fastapi import HTTPException
from sqlalchemy import and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.llm import Model, ModelCategoryKey, ModelSettings, Provider, ProviderStatus
from app.schemas.generation_canvas import (
    CanvasModelOption, CanvasModelOptionDetail, CanvasModelOptionPage, CanvasModelPurpose, CanvasModelUnavailableReason,
)
from app.services.generation_canvas.capabilities import canvas_text_response_mode, canvas_video_modes, model_capability, video_timing
from app.services.llm.model_capabilities import model_operation_capabilities
from app.services.llm.provider_bootstrap import bootstrap_builtin_providers
from app.services.llm.provider_registry import list_registered_providers
from app.services.llm.provider_resolver import resolve_provider_config_from_provider


async def enable_subject_images(db: AsyncSession, model_id: str):
    model = await db.get(Model, model_id, with_for_update=True)
    if model is None:
        raise HTTPException(404, 'Model not found')
    capability = await model_capability(db, model_id)
    if capability.can_enable_subject_images:
        profile = dict(model.capability_profile)
        modes = dict(profile['video_modes'])
        modes['subject_reference'] = {**modes['subject_reference'], 'reference_kinds': ['image']}
        model.capability_profile = {**profile, 'video_modes': modes}
        await db.flush()
    elif 'subject_image' not in capability.input_ports:
        raise HTTPException(409, '模型能力已变更，请重新检查主体参考设置')
    return await get_canvas_model_option(db, model_id)


def _supports_canvas_operation(model: Model, provider: Provider, purpose: CanvasModelPurpose | None) -> bool:
    if model.category == ModelCategoryKey.text:
        features = model_operation_capabilities(model, provider, 'chat').features
        return purpose is None and canvas_text_response_mode(features) is not None
    if model.category == ModelCategoryKey.image:
        operation = model_operation_capabilities(model, provider, 'image_generation')
        modes = {name for name, rule in operation.image_modes.items() if rule.supported and (
            name == 'text_to_image' or rule.max_reference_images != 0)}
    else:
        operation = model_operation_capabilities(model, provider, 'video_generation')
        modes = {name for name, rule in canvas_video_modes(
            provider.provider_key, operation.video_modes).items()
            if rule.supported and (name != 'reference_videos' or 'video' in (rule.reference_kinds or ()))}
    if purpose == 'edit_video':
        purpose = 'reference_videos'
    return (operation.features.remote_task or operation.features.direct_result) and (
        purpose in modes if purpose is not None else bool(modes))


def _unavailable_reason(model: Model, provider: Provider,
                        purpose: CanvasModelPurpose | None = None) -> CanvasModelUnavailableReason | None:
    if provider.status == ProviderStatus.disabled:
        return 'provider_disabled'
    try:
        resolve_provider_config_from_provider(provider=provider, category=ModelCategoryKey(model.category))
    except HTTPException:
        return 'provider_unavailable'
    return None if _supports_canvas_operation(model, provider, purpose) else 'operation_unavailable'


def _cursor_values(cursor: str) -> tuple[str, str]:
    try:
        values = json.loads(urlsafe_b64decode(cursor))
        if isinstance(values, list) and len(values) == 2 and all(isinstance(value, str) for value in values):
            return values[0], values[1]
    except ValueError:
        pass
    raise HTTPException(422, 'Invalid canvas model cursor')


async def list_canvas_model_options(
    db: AsyncSession, *, category: ModelCategoryKey, purpose: CanvasModelPurpose | None,
    q: str, cursor: str | None, page_size: int, video_planning: bool = False,
) -> CanvasModelOptionPage:
    """Filter by DB fields and then resolve capabilities until one visible page is filled."""
    if video_planning and (category != ModelCategoryKey.video or purpose is not None):
        raise HTTPException(422, '分镜规划仅用于不指定运行模式的视频模型列表')
    bootstrap_builtin_providers()
    provider_filters = []
    for spec in list_registered_providers(category):
        conditions = [Provider.provider_key == spec.key]
        if not video_planning and spec.requires_api_key:
            conditions.append(func.trim(Provider.api_key) != '')
        if not video_planning and spec.requires_api_secret:
            conditions.append(func.trim(Provider.api_secret) != '')
        provider_filters.append(and_(*conditions))
    if not provider_filters:
        return CanvasModelOptionPage(items=[])
    query = select(Model, Provider).join(Model.provider).where(
        Model.category == category, Provider.status != ProviderStatus.disabled, or_(*provider_filters)).order_by(Model.name, Model.id)
    if keyword := q.strip():
        query = query.where(or_(Model.name.icontains(keyword, autoescape=True), Model.description.icontains(keyword, autoescape=True)))
    after = _cursor_values(cursor) if cursor else None
    items: list[CanvasModelOption] = []
    batch_size = page_size + 1
    while True:
        batch = query
        if after:
            name, model_id = after
            batch = batch.where(or_(Model.name > name, and_(Model.name == name, Model.id > model_id)))
        rows = (await db.execute(batch.limit(batch_size))).all()
        for model, provider in rows:
            if not video_planning and _unavailable_reason(model, provider) is not None:
                continue
            unavailable = purpose is not None and not _supports_canvas_operation(model, provider, purpose)
            if unavailable and purpose != 'edit_video':
                continue
            if video_planning:
                unavailable = not (await get_video_planning_option(db, model.id)).capability
            if len(items) == page_size:
                last = items[-1]
                next_cursor = urlsafe_b64encode(json.dumps([last.name, last.id]).encode()).decode()
                return CanvasModelOptionPage(items=items, next_cursor=next_cursor)
            items.append(CanvasModelOption(id=model.id, name=model.name, disabled=unavailable))
        if len(rows) < batch_size:
            return CanvasModelOptionPage(items=items)
        last_model = rows[-1][0]
        after = (last_model.name, last_model.id)


async def get_canvas_model_option(db: AsyncSession, model_id: str) -> CanvasModelOptionDetail:
    """Read a pinned or system default model without touching the candidate list."""
    model = await db.get(Model, model_id)
    if model is None:
        return CanvasModelOptionDetail(id=model_id, unavailable_reason='model_not_found')
    provider = await db.get(Provider, model.provider_id)
    reason = _unavailable_reason(model, provider) if provider is not None else 'provider_unavailable'
    return CanvasModelOptionDetail(id=model.id, name=model.name, category=model.category, unavailable_reason=reason,
                                   capability=await model_capability(db, model_id) if reason is None else None)


def _has_video_timing(capability) -> bool:
    """与分镜制作器一致，分辨率声明须与模型范围及片段的 600 秒上限有交集。"""
    low, high = capability.min_seconds or 1, min(capability.max_seconds or 600, 600)
    for rule in capability.video_modes.values():
        if not rule.supported:
            continue
        if not rule.duration_by_resolution and capability.max_seconds and capability.min_seconds and low <= high:
            return True
        for limit in rule.duration_by_resolution.values():
            if isinstance(limit, list):
                if any(low <= value <= high for value in limit):
                    return True
            elif max(low, limit.min_seconds) <= min(high, limit.max_seconds):
                return True
    return False


async def get_video_planning_option(db: AsyncSession, model_id: str, *, selecting: bool = False) -> CanvasModelOptionDetail:
    """已选视频模型只需能规划片段，调用凭据与启停状态留到运行视频卡时检查。"""
    model = await db.get(Model, model_id)
    if model is None:
        return CanvasModelOptionDetail(id=model_id, unavailable_reason='model_not_found')
    option = CanvasModelOptionDetail(id=model.id, name=model.name, category=model.category)
    if selecting and (await db.get(Provider, model.provider_id)).status == ProviderStatus.disabled:
        option.unavailable_reason = 'provider_disabled'
    elif model.category == ModelCategoryKey.video:
        capability = await model_capability(db, model_id, video_planning=True)
        if _has_video_timing(capability):
            option.capability = capability
    return option


async def default_video_option(db: AsyncSession, *, planning: bool = False) -> CanvasModelOptionDetail | None:
    """Return the available system default for a new video card."""
    settings = await db.get(ModelSettings, 1)
    if settings and settings.default_video_model_id:
        option = (await get_video_planning_option(db, settings.default_video_model_id, selecting=True) if planning
                  else await get_canvas_model_option(db, settings.default_video_model_id))
        if option.category == ModelCategoryKey.video and option.capability:
            return option
    return None


async def video_planning_basis(db: AsyncSession, cards: list[dict]) -> dict:
    """Bind planning options to new cards and the current models of visible video cards."""
    selected = {card['id']: card.get('model_id') for card in cards if card.get('type') == 'model.video'}
    default = await default_video_option(db)
    models = {default.id: video_timing(default.capability)} if default and default.capability else {}
    for key in dict.fromkeys(selected.values()):
        if key and key not in models:
            option = await get_canvas_model_option(db, key)
            if option.capability:
                models[key] = video_timing(option.capability)
    return {'new_card_model': default.id if default else None, 'existing_cards': selected, 'models': models}

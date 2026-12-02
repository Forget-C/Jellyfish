"""任务提交时固定执行依据，调用供应商时读取当前凭据。"""

from typing import Any

from fastapi import HTTPException
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.integrations.media_provider import ProviderDataError
from app.models.llm import Model, ModelCategoryKey, Provider
from app.services.llm.provider_resolver import ResolvedProviderConfig, resolve_provider_config_from_provider


class ModelExecutionBasis(BaseModel):
    """经受理的模型身份、路由及影响产出的参数。"""

    model_id: str
    model_name: str
    provider_id: str
    provider_key: str
    base_url: str | None
    model_params: dict[str, Any]
    capability_profile: dict[str, Any] | None = None


def _without_credentials(params: dict[str, Any]) -> dict[str, Any]:
    private = {"authorization", "proxy-authorization", "api-key", "x-api-key", "api_key",
               "api_secret", "openai_api_key", "access_token", "access_key", "secret_key",
               "token", "client_secret", "password"}
    return {
        key: _without_credentials(value) if isinstance(value, dict) else value
        for key, value in params.items() if key.lower() not in private
    }


def freeze_model_execution(model: Model, provider: Provider, config: ResolvedProviderConfig) -> ModelExecutionBasis:
    """构造不包含认证材料的模型执行依据。"""
    return ModelExecutionBasis(
        model_id=model.id, model_name=model.name, provider_id=provider.id, provider_key=config.provider_key,
        base_url=config.base_url, model_params=_without_credentials(model.params or {}),
        capability_profile=model.capability_profile,
    )


async def resolve_task_model_execution(
    db: AsyncSession, basis: ModelExecutionBasis, category: ModelCategoryKey, *, verify_model: bool = True,
) -> ResolvedProviderConfig:
    """核对原始服务入口。已受理的远端任务按原任务 ID 查询时可跳过型号核对。"""
    provider = await db.get(Provider, basis.provider_id)
    if provider is None:
        raise ProviderDataError("task_provider_unavailable")
    if provider.provider_key != basis.provider_key:
        raise ProviderDataError("task_provider_route_changed")
    if verify_model:
        model = await db.get(Model, basis.model_id)
        if model is None:
            raise ProviderDataError("task_model_unavailable")
        if model.provider_id != basis.provider_id or model.category != category:
            raise ProviderDataError("task_model_binding_changed")
        if model.name != basis.model_name:
            raise ProviderDataError("task_model_name_changed")
    try:
        config = resolve_provider_config_from_provider(provider=provider, category=category)
    except HTTPException as error:
        raise ProviderDataError("task_provider_unavailable") from error
    if config.base_url != basis.base_url:
        raise ProviderDataError("task_provider_endpoint_changed")
    return config

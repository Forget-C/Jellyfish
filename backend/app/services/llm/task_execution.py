"""任务提交时固定执行依据，调用供应商时读取当前凭据。"""

from dataclasses import replace
from typing import Any

import httpx
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts.generation import FrozenGenerationConfig
from app.core.contracts.model_execution import ModelExecutionBasis
from app.core.integrations.media_provider import ProviderDataError
from app.models.llm import Model, ModelCategoryKey, Provider
from app.services.llm.provider_resolver import ResolvedProviderConfig, resolve_provider_config_from_provider


_AUTH_FIELDS = {
    "authorization", "proxy-authorization", "api-key", "x-api-key", "api_key",
    "api_secret", "openai_api_key", "access_token", "access_key", "secret_key",
    "token", "client_secret", "password",
}


def _execution_endpoint(base_url: str | None) -> str | None:
    if not base_url:
        return base_url
    url = httpx.URL(base_url)
    query = url.params.multi_items()
    public_query = [(key, value) for key, value in query if key.lower() not in _AUTH_FIELDS]
    if not url.userinfo and len(public_query) == len(query):
        return base_url
    return str(url.copy_with(userinfo=None, params=public_query))


def without_model_credentials(params: dict[str, Any]) -> dict[str, Any]:
    """Keep the persisted model parameters free of transport authentication."""
    def clean(value: Any) -> Any:
        if isinstance(value, list):
            return [clean(item) for item in value]
        if isinstance(value, dict):
            return {name: clean(item) for name, item in value.items() if name.lower() not in _AUTH_FIELDS}
        return value

    return clean(params)


def freeze_model_execution(model: Model, provider: Provider, config: ResolvedProviderConfig) -> ModelExecutionBasis:
    """构造不包含认证材料的模型执行依据。"""
    return ModelExecutionBasis(
        model_id=model.id, model_name=model.name, provider_id=provider.id, provider_key=config.provider_key,
        base_url=_execution_endpoint(config.base_url), model_params=without_model_credentials(model.params or {}),
        capability_profile=model.capability_profile,
    )


def freeze_generation_config(model: Model, provider: Provider, config: ResolvedProviderConfig) -> FrozenGenerationConfig:
    """将提交时的模型依据序列化为生成任务和画布共用的私有快照。"""
    try:
        basis = freeze_model_execution(model, provider, config)
        return FrozenGenerationConfig(
            runtime_model_id=basis.model_id, **basis.model_dump(exclude={"model_id"}),
        )
    except (ValidationError, httpx.InvalidURL) as exc:
        raise HTTPException(422, detail="generation_model_unavailable") from exc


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
    if _execution_endpoint(config.base_url) != basis.base_url:
        raise ProviderDataError("task_provider_endpoint_changed")
    headers = (model.params or {}).get("default_headers") if verify_model else None
    if isinstance(headers, dict):
        auth_headers = {key: value for key, value in headers.items() if key.lower() in _AUTH_FIELDS}
        return replace(config, auth_headers=auth_headers)
    return config


def frozen_model_basis(frozen: FrozenGenerationConfig) -> ModelExecutionBasis:
    """Read the route and original parameters from a runtime-credential generation snapshot."""
    return ModelExecutionBasis.model_validate({
        "model_id": frozen.runtime_model_id,
        **frozen.model_dump(exclude={"runtime_model_id", "text_response_mode"}),
    })

def runtime_text_parameters(params: dict[str, Any], config: ResolvedProviderConfig) -> dict[str, Any]:
    """Use only the current recognized credentials, retaining admitted non-auth defaults."""
    if not config.auth_headers:
        return dict(params)
    return {**params, "default_headers": {**(params.get("default_headers") or {}), **config.auth_headers}}

"""任务提交时固定执行依据，调用供应商时读取当前凭据。"""

from dataclasses import replace
from hashlib import sha256
from json import dumps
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


def _dispatch_profile(profile, tool_free):
    """只允许已禁止携带工具的请求忽略工具声明差异，仍核对输入输出和上下文限制。"""
    if not tool_free:
        return profile
    tool_fields = {"tool_calling", "tool_results", "parallel_tool_calls", "streaming_tool_arguments"}
    return {key: value for key, value in (profile or {}).items() if key not in tool_fields}


async def resolve_task_model_execution(
    db: AsyncSession, basis: ModelExecutionBasis, category: ModelCategoryKey, *, verify_model: bool = True,
    for_dispatch: bool = False, tool_free: bool = False, frozen_text_mode: str | None = None,
) -> ResolvedProviderConfig:
    """核对原始服务入口。已受理的远端任务按原任务 ID 查询时可跳过型号核对。"""
    provider = await db.get(Provider, basis.provider_id, with_for_update=for_dispatch)
    if provider is None:
        raise ProviderDataError("task_provider_unavailable")
    if provider.provider_key != basis.provider_key:
        raise ProviderDataError("task_provider_route_changed")
    if verify_model:
        model = await db.get(Model, basis.model_id, with_for_update=for_dispatch)
        if model is None:
            raise ProviderDataError("task_model_unavailable")
        if model.provider_id != basis.provider_id or model.category != category:
            raise ProviderDataError("task_model_binding_changed")
        if model.name != basis.model_name:
            raise ProviderDataError("task_model_name_changed")
        # 默认参数沿用受理值，预占时锁定服务和模型，核对协议与声明能力。
        if for_dispatch and frozen_text_mode:
            # 单卡沿用已受理的协议与响应模式。新增流式支持不影响原普通请求。
            current = dict(model.capability_profile or {})
            accepted = dict(basis.capability_profile or {})
            if frozen_text_mode != 'streaming':
                current.pop('native_streaming', None)
                accepted.pop('native_streaming', None)
            if current != accepted:
                raise ProviderDataError("task_model_capability_changed")
        elif for_dispatch and (_dispatch_profile(model.capability_profile, tool_free)
                             != _dispatch_profile(basis.capability_profile, tool_free)
                             or bool((model.params or {}).get("use_responses_api"))
                             != bool(basis.model_params.get("use_responses_api"))):
            raise ProviderDataError("task_model_capability_changed")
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


class ChapterModelChanged(Exception):
    """章节 Agent 必须停止，不允许把模型失效当作普通格式错误再次尝试。"""


async def resolve_chapter_model(db: AsyncSession, basis: ModelExecutionBasis) -> ResolvedProviderConfig:
    """每次发送前检查原路由和当前工具能力，绝不改用新的默认模型。"""
    from app.services.llm.model_capabilities import require_storyboard_tools
    try:
        config = await resolve_task_model_execution(db, basis, ModelCategoryKey.text)
        model = await db.get_one(Model, basis.model_id)
        if bool((model.params or {}).get('use_responses_api')) != bool(basis.model_params.get('use_responses_api')):
            raise ChapterModelChanged('原文本模型请求地址已变化')
        await require_storyboard_tools(db, basis.model_id)
    except ProviderDataError as error:
        reason = {
            'task_provider_endpoint_changed': '原文本模型地址已变化',
            'task_model_binding_changed': '原文本模型的供应商归属或类别已变化',
            'task_model_name_changed': '原文本模型型号已变化',
            'task_provider_unavailable': '原文本模型服务商已停用或不可用',
        }.get(str(error), '原文本模型已删除或接入已变化')
        raise ChapterModelChanged(reason) from error
    except HTTPException as error:
        raise ChapterModelChanged(error.detail) from error
    return config


async def chapter_retry_basis(db, source):
    """换模仅认可当前执行快照的确认，确认期间再变化则重新核对。"""
    from app.services.generation_canvas.errors import diagnostic
    from app.services.llm.resolver import get_model_by_category

    model = await get_model_by_category(db, ModelCategoryKey.text)
    provider = await db.get_one(Provider, model.provider_id)
    config = resolve_provider_config_from_provider(provider=provider, category=ModelCategoryKey.text)
    basis = freeze_model_execution(model, provider, config).model_dump(mode='json')
    previous = source.input_snapshot['model_execution_basis']
    if basis != previous:
        token = sha256(dumps(basis, sort_keys=True).encode()).hexdigest()
        if db.info.get('storyboard_model') != token:
            raise diagnostic('CONFIRM_STORYBOARD_MODEL', '请确认更换文本模型后继续',
                             {'previous': previous['model_name'], 'next': model.name, 'provider': provider.name,
                              'confirmation': token}, status=409, blocks=['retry'])
    return basis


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

"""Resolve model declarations against the capabilities of each integrated operation."""

from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from app.services.llm.capability_verification import list_verifications
from app.core.contracts.model_capabilities import EffectiveModelCapabilities, ModelCapabilityProfile, ModelOperation, ModelOperationCapabilities
from app.models.llm import Model, Provider, ProviderStatus
from app.core.integrations.model_capabilities import describe_operation


def model_operation_capabilities(model: Model, provider: Provider, operation: ModelOperation,
                                 profile: ModelCapabilityProfile | None = None, *, planning: bool = False) -> ModelOperationCapabilities:
    """查询登记模型在指定操作下的有效能力。调用方可复用已加载的模型记录。"""
    category = {"image_generation": "image", "video_generation": "video"}.get(operation, "text")
    if model.category != category or (not planning and provider.status == ProviderStatus.disabled):
        return ModelOperationCapabilities()
    return describe_operation(provider.provider_key, model.name,
                              profile or ModelCapabilityProfile.model_validate(model.capability_profile or {}), operation)


def effective_chat_capabilities(model: Model, provider: Provider, profile: ModelCapabilityProfile) -> EffectiveModelCapabilities:
    """供画布助手判断已登记模型的聊天能力。"""
    return model_operation_capabilities(model, provider, "chat", profile).features


async def require_storyboard_tools(db: AsyncSession, model_id: str) -> None:
    """仅采用当前接入最近一次明确的工具验证结论，临时请求失败不改变准入。"""
    model = await db.get(Model, model_id)
    provider = await db.get(Provider, model.provider_id) if model else None
    if not model or not provider:
        raise HTTPException(400, '文本模型不可用')
    features = model_operation_capabilities(model, provider, 'chat').features
    if not (features.text_inputs and features.text_outputs and features.tool_calling and features.tool_results):
        raise HTTPException(400, '文本模型需支持文本输入输出、工具调用和工具结果回传')
    for check in await list_verifications(db, model):
        if not check.current or check.capability != 'tool_calling':
            continue
        if check.reason == 'verified':
            break
        if check.reason in ('tool_not_called', 'tool_result_not_used'):
            raise HTTPException(400, '当前接入未通过工具调用和工具结果回传验证')

"""给 Celery worker 使用的同步 LLM runtime。"""

from __future__ import annotations

from fastapi import HTTPException
from langchain_core.language_models.chat_models import BaseChatModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.llm import Model, ModelCategoryKey, ModelSettings, Provider
from app.services.llm.resolver import build_provider_agent_model


def _default_model_id(settings_row: ModelSettings | None, category: ModelCategoryKey) -> str | None:
    if settings_row is None:
        return None
    if category == ModelCategoryKey.text:
        return settings_row.default_text_model_id
    if category == ModelCategoryKey.image:
        return settings_row.default_image_model_id
    return settings_row.default_video_model_id


def _require_provider_and_model_sync(
    db: Session,
    *,
    category: ModelCategoryKey,
) -> tuple[Provider, Model]:
    settings_row = db.scalar(select(ModelSettings))
    model_id = _default_model_id(settings_row, category)
    if not model_id:
        raise HTTPException(status_code=503, detail=f"No default model configured for category={category.value}")

    model = db.get(Model, model_id)
    if model is None:
        raise HTTPException(status_code=503, detail=f"Configured default model not found: {model_id}")

    provider = db.get(Provider, model.provider_id)
    if provider is None:
        raise HTTPException(status_code=503, detail=f"Provider not found for model_id={model.id}")

    return provider, model


def build_default_text_llm_sync(
    db: Session,
    *,
    thinking: bool,
) -> BaseChatModel:
    provider, model = _require_provider_and_model_sync(db, category=ModelCategoryKey.text)

    return build_provider_agent_model(provider=provider, model=model, thinking=thinking)

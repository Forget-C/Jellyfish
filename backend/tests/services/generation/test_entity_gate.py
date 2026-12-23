"""生成实体门禁的目标归属校验测试。"""

from __future__ import annotations

from sqlalchemy.ext.asyncio import create_async_engine
from app.core.db import Base
from app.models.llm import Model, Provider
from tests.support.tenant import business_sessions

import pytest
from fastapi import HTTPException

from app.core.contracts.generation import (
    GenerationCommand,
    GenerationDelivery,
    GenerationModality,
    GenerationOperation,
    GenerationSubmitRequest,
    GenerationTarget,
    GenerationTargetKind,
    ImageGenerationOperationInput,
)
from app.models.studio import Actor, ActorImage
from app.services.generation.gate import GenerationEntityGate


def _asset_image_command(*, asset_id: str) -> GenerationCommand:
    """构造只用于目标验证的图片资产图片任务命令。"""

    return GenerationCommand(
        modality=GenerationModality.image,
        operation=GenerationOperation.image_generation,
        delivery=GenerationDelivery.async_polling,
        target=GenerationTarget(
            kind=GenerationTargetKind.asset_image_slot,
            entity_id=asset_id,
            slot_id="12",
            asset_type="actor",
        ),
        request=GenerationSubmitRequest(
            model_id="image-model",
            execution_prompt="生成演员图片",
            operation_input=ImageGenerationOperationInput(),
        ),
    )


@pytest.mark.asyncio
@pytest.mark.parametrize("parent", ["actor-1", "actor-other"])
async def test_asset_image_slot_requires_matching_asset(parent):
    """真实受限会话中的槽位只可由其父资产用于生成。"""
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    try:
        async with engine.begin() as connection:
            await connection.run_sync(Base.metadata.create_all)
        async with (await business_sessions(engine))() as db:
            db.add(Provider(id="provider", name="本地", provider_key="openai",
                            base_url="http://127.0.0.1", api_key="local"))
            await db.flush()
            db.add(Model(id="image-model", provider_id="provider", name="image", category="image"))
            db.add_all([Actor(id=key, name=key, style="realistic") for key in ("actor-1", "actor-other")])
            await db.flush()
            db.add(ActorImage(id=12, actor_id=parent, view_angle="FRONT"))
            await db.flush()
            gate = GenerationEntityGate()
            command = _asset_image_command(asset_id="actor-1")
            if parent == "actor-1":
                await gate.validate(db, command)
            else:
                with pytest.raises(HTTPException) as error:
                    await gate.validate(db, command)
                assert error.value.status_code == 404
                assert error.value.detail == "target_not_found"
    finally:
        await engine.dispose()

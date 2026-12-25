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
from app.models.studio import Actor, ActorImage, Prop, PropImage
from app.services.generation.gate import GenerationEntityGate


def _asset_image_command(*, asset_id: str, kind: str) -> GenerationCommand:
    """构造只用于目标验证的图片资产图片任务命令。"""

    return GenerationCommand(
        modality=GenerationModality.image,
        operation=GenerationOperation.image_generation,
        delivery=GenerationDelivery.async_polling,
        target=GenerationTarget(
            kind=GenerationTargetKind.asset_image_slot,
            entity_id=asset_id,
            slot_id="12",
            asset_type=kind,
        ),
        request=GenerationSubmitRequest(
            model_id="image-model",
            execution_prompt="生成资产图片",
            operation_input=ImageGenerationOperationInput(),
        ),
    )


@pytest.mark.asyncio
@pytest.mark.parametrize("parent", ["actor-1", "actor-other", "prop-1", "prop-other"])
async def test_asset_image_slot_requires_matching_asset(parent):
    """同一资产才能使用所属槽位。旧演员槽位即便匹配也已停写。"""
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    try:
        async with engine.begin() as connection:
            await connection.run_sync(Base.metadata.create_all)
        async with (await business_sessions(engine))() as db:
            db.add(Provider(id="provider", name="本地", provider_key="openai",
                            base_url="http://127.0.0.1", api_key="local"))
            await db.flush()
            db.add(Model(id="image-model", provider_id="provider", name="image", category="image"))
            kind = parent.split("-")[0]
            model = Actor if kind == "actor" else Prop
            asset_id = f"{kind}-1"
            db.add_all([model(id=key, name=key, style="realistic") for key in (asset_id, f"{kind}-other")])
            await db.flush()
            if kind == "actor":
                db.add(ActorImage(id=12, actor_id=parent, view_angle="FRONT"))
            else:
                db.add(PropImage(id=12, prop_id=parent, view_angle="FRONT"))
            await db.flush()
            gate = GenerationEntityGate()
            command = _asset_image_command(asset_id=asset_id, kind=kind)
            if parent == "actor-1":
                with pytest.raises(HTTPException) as error:
                    await gate.validate(db, command)
                assert error.value.status_code == 409
                assert "演员图片槽位已停写" in error.value.detail
            elif parent == asset_id:
                await gate.validate(db, command)
            else:
                with pytest.raises(HTTPException) as error:
                    await gate.validate(db, command)
                assert error.value.status_code == 404
                assert error.value.detail == "target_not_found"
    finally:
        await engine.dispose()

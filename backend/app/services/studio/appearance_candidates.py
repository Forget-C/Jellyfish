"""外貌文字直接进入统一图片生成任务。"""

from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts.generation import (
    GenerationCommand, GenerationDelivery, GenerationModality, GenerationOperation, GenerationSubmitRequest,
    GenerationTarget, GenerationTargetKind, ImageGenerationOperationInput,
)
from app.schemas.task import TaskCreatedRead
from app.services.generation.gate import GenerationEntityGate
from app.services.generation.submission import GenerationSubmitter


class AppearanceCandidateRequest(BaseModel, extra="forbid", str_strip_whitespace=True):
    """首图只需要外貌要求，模型沿用租户默认图片模型。"""

    appearance: str = Field(min_length=1, max_length=8000)


async def submit_appearance_candidate(
    db: AsyncSession, project_id: str, body: AppearanceCandidateRequest,
) -> TaskCreatedRead:
    """项目本身是候选的业务目标，执行和归档沿用原发起人。"""
    command = GenerationCommand(
        modality=GenerationModality.image, operation=GenerationOperation.image_generation,
        delivery=GenerationDelivery.async_polling,
        target=GenerationTarget(kind=GenerationTargetKind.appearance_candidate, entity_id=project_id),
        request=GenerationSubmitRequest(
            execution_prompt=body.appearance,
            operation_input=ImageGenerationOperationInput(target_ratio="1:1"),
        ),
    )
    accepted = await GenerationSubmitter(entity_gate=GenerationEntityGate()).submit_async(db, command)
    return TaskCreatedRead(task_id=accepted.task_id, status=accepted.status)

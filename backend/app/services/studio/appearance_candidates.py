"""外貌文字直接进入统一图片生成任务。"""

from pydantic import BaseModel, Field

from app.core.contracts.generation import (
    GenerationCommand, GenerationDelivery, GenerationModality, GenerationOperation, GenerationSubmitRequest,
    GenerationTarget, GenerationTargetKind, ImageGenerationOperationInput,
)
from app.core.tenant_access import TenantAsyncSession
from app.schemas.task import TaskCreatedRead
from app.services.generation.gate import GenerationEntityGate
from app.services.generation.submission import GenerationSubmitter


class AppearanceCandidateRequest(BaseModel, extra="forbid", str_strip_whitespace=True):
    """首图只需要外貌要求，模型沿用租户默认图片模型。"""

    appearance: str = Field(min_length=1, max_length=8000)
    actor_features: str = Field(default="", max_length=8000)
    performance: str = Field(default="", max_length=8000)
    style: str = Field(default="", max_length=200)
    portrait_template: str = Field(default="", max_length=1000)
    suggestion: str = Field(default="", max_length=1000)

    def prompt(self) -> str:
        """仅按本次确认的文字编排，旧请求缺少可选项时保持原样。"""
        return "\n".join(filter(None, [
            self.appearance,
            self.actor_features and "演员基础特征：" + self.actor_features,
            self.performance and "角色表现要求：" + self.performance,
            self.style and "风格：" + self.style,
            self.portrait_template,
            self.suggestion and "本次建议：" + self.suggestion,
        ]))


class ProjectAppearanceCandidateRequest(AppearanceCandidateRequest):
    """已有制作角色可作出处，未保存的试验只提供本次外貌文字。"""

    source_character_id: str | None = Field(default=None, min_length=1, max_length=64)


async def submit_appearance_candidate(
    db: TenantAsyncSession, project_id: str | None, body: AppearanceCandidateRequest,
) -> TaskCreatedRead:
    """库目标取自当前可信租户，项目目标独立核实项目资格。"""
    target = (GenerationTarget(kind=GenerationTargetKind.appearance_candidate, entity_id=project_id)
              if project_id is not None else GenerationTarget(
                  kind=GenerationTargetKind.library_appearance_candidate,
                  entity_id=db.access.principal.membership.tenant_id,
              ))
    command = GenerationCommand(
        modality=GenerationModality.image, operation=GenerationOperation.image_generation,
        delivery=GenerationDelivery.async_polling,
        target=target, candidate_appearance=body.appearance,
        source_character_id=body.source_character_id if isinstance(body, ProjectAppearanceCandidateRequest) else None,
        request=GenerationSubmitRequest(
            execution_prompt=body.prompt(),
            operation_input=ImageGenerationOperationInput(target_ratio="1:1"),
        ),
    )
    accepted = await GenerationSubmitter(entity_gate=GenerationEntityGate()).submit_async(db, command)
    return TaskCreatedRead(task_id=accepted.task_id, status=accepted.status)

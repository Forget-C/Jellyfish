"""外貌文字直接进入统一图片生成任务。"""

from typing import Literal
from uuid import uuid4

from fastapi import HTTPException

from pydantic import BaseModel, Field

from app.core.contracts.generation import (
    CandidateActor, CandidateView, GenerationCommand, GenerationDelivery, GenerationModality, GenerationOperation, GenerationSubmitRequest,
    GenerationTarget, GenerationTargetKind, ImageGenerationOperationInput,
)
from app.core.contracts.media import ImageMediaInput, MediaReference
from app.core.integrations.image_capabilities import resolve_image_mode
from app.services.llm.manage import get_image_generation_options
from app.core.tenant_access import TenantAsyncSession
from app.models.studio_assets import Actor
from app.models.studio_asset_images import ActorImage
from app.services.studio.project_access import require_project
from app.schemas.task import TaskCreatedRead
from app.services.generation.gate import GenerationEntityGate
from app.services.generation.submission import GenerationSubmitter


_PURPOSES = {"appearance": "外貌", "role": "角色要求", "look": "造型", "costume_prop": "服装道具", "other": "其他参考"}


_VIEWS = {"FRONT": "正面", "LEFT": "侧面", "TOP": "俯视", "BACK": "背面"}


class CandidateBatchRead(TaskCreatedRead):
    """保留首项回执，另按确认顺序返回每张图的独立统一任务。"""

    task_ids: list[str]


class CandidateReference(BaseModel, extra="forbid"):
    """图片顺序取自确认列表，用途随同一位置写入最终提示词。"""

    file_id: str = Field(min_length=1, max_length=64)
    source_image_id: int | None = Field(default=None, gt=0)
    purpose: Literal["appearance", "role", "look", "costume_prop", "other"]


class AppearanceCandidateRequest(BaseModel, extra="forbid", str_strip_whitespace=True):
    """首图只需要外貌要求，模型沿用租户默认图片模型。"""

    appearance: str = Field(min_length=1, max_length=8000)
    source_actor_id: str | None = Field(default=None, min_length=1, max_length=64)
    actor_features: str = Field(default="", max_length=8000)
    performance: str = Field(default="", max_length=8000)
    style: str = Field(default="", max_length=200)
    portrait_template: str = Field(default="", max_length=1000)
    suggestion: str = Field(default="", max_length=1000)
    references: list[CandidateReference] = Field(default_factory=list)

    views: list[Literal["UNKNOWN", "FRONT", "LEFT", "TOP", "BACK"]] = Field(
        default_factory=lambda: ["UNKNOWN"], min_length=1, max_length=10,
        description="按确认顺序每项独立请求一张，不自动补齐视角",
    )
    expected_model_id: str | None = Field(default=None, min_length=1)
    expected_model_name: str | None = Field(default=None, min_length=1)

    def prompt(self, angle: str) -> str:
        """仅按本次确认的文字编排，旧请求缺少可选项时保持原样。"""
        return "\n".join(filter(None, [
            self.appearance,
            self.actor_features and "演员基础特征：" + self.actor_features,
            self.performance and "角色表现要求：" + self.performance,
            self.style and "风格：" + self.style,
            self.portrait_template,
            self.suggestion and "本次建议：" + self.suggestion,
            *(f"参考图 {index}：{_PURPOSES[ref.purpose]}" for index, ref in enumerate(self.references, 1)),
            "视角：" + _VIEWS[angle] if angle in _VIEWS else "",
        ]))


class ProjectAppearanceCandidateRequest(AppearanceCandidateRequest):
    """已有制作角色可作出处，未保存的试验只提供本次外貌文字。"""

    source_character_id: str | None = Field(default=None, min_length=1, max_length=64)


async def _reference_actor(
    db: TenantAsyncSession, project_id: str | None, body: AppearanceCandidateRequest,
) -> CandidateActor | None:
    """只核实明确选择的原成员，不随主图、选角或默认项的变化替换参考。"""
    if body.source_actor_id is None:
        if any(ref.source_image_id for ref in body.references):
            raise HTTPException(422, "请选择参考演员")
        return None
    if project_id is not None:
        await require_project(db, project_id, "read", lock=True)
    actor = await db.get(Actor, body.source_actor_id, with_for_update=True)
    if not actor or actor.id != body.source_actor_id or actor.project_id != project_id:
        raise HTTPException(404, "当前范围未找到参考演员")
    for ref in body.references:
        if ref.source_image_id:
            photo = await db.get(ActorImage, ref.source_image_id, with_for_update=True)
            if not photo or photo.actor_id != actor.id or photo.file_id != ref.file_id:
                raise HTTPException(409, "档案照已变化，请重新选择")
    return CandidateActor(id=actor.id, name=actor.name, image_ids=[ref.source_image_id for ref in body.references])


async def submit_appearance_candidate(
    db: TenantAsyncSession, project_id: str | None, body: AppearanceCandidateRequest,
) -> CandidateBatchRead:
    """库目标取自当前可信租户，项目目标独立核实项目资格。"""
    target = (GenerationTarget(kind=GenerationTargetKind.appearance_candidate, entity_id=project_id)
              if project_id is not None else GenerationTarget(
                  kind=GenerationTargetKind.library_appearance_candidate,
                  entity_id=db.access.principal.membership.tenant_id,
              ))
    actor = await _reference_actor(db, project_id, body)
    options = await get_image_generation_options(db)
    if ((body.expected_model_id and body.expected_model_id != options.model_id)
            or (body.expected_model_name and body.expected_model_name != options.model_name)):
        raise HTTPException(409, "图片模型已更改，请重新核对模型和参数")
    mode = resolve_image_mode(options.provider, len(body.references))
    rule = options.effective_image_modes.get(mode)
    if not rule or not rule.supported:
        raise HTTPException(422, "当前模型不支持此生成方式，请调整参考图或图片模型")
    total = len(body.views)
    if rule.max_outputs is not None and total > rule.max_outputs:
        raise HTTPException(422, f"当前模型最多支持 {rule.max_outputs} 张，请减少数量")
    # 在同一业务事务内受理整组，任何一项预检失败时都不发布任务。
    batch_id = uuid4().hex
    submitter = GenerationSubmitter(entity_gate=GenerationEntityGate())
    accepted = []
    for position, angle in enumerate(body.views, 1):
        view = CandidateView(batch_id=batch_id, position=position, total=total, angle=angle)
        command = _view_command(body, target, options.model_id, view, actor)
        accepted.append(await submitter.submit_async(db, command))
    return CandidateBatchRead(task_id=accepted[0].task_id, status=accepted[0].status,
                              task_ids=[item.task_id for item in accepted])


def _view_command(body: AppearanceCandidateRequest, target: GenerationTarget,
                  model_id: str, view: CandidateView, actor: CandidateActor | None) -> GenerationCommand:
    """每项任务只使用该项确认的角度，统一任务独立执行、归档和核权。"""
    return GenerationCommand(
        modality=GenerationModality.image, operation=GenerationOperation.image_generation,
        delivery=GenerationDelivery.async_polling,
        target=target, candidate_actor=actor, candidate_appearance=body.appearance,
        candidate_view=view if view.total > 1 or view.angle != "UNKNOWN" else None,
        candidate_purposes=[ref.purpose for ref in body.references],
        source_character_id=body.source_character_id if isinstance(body, ProjectAppearanceCandidateRequest) else None,
        request=GenerationSubmitRequest(
            model_id=model_id, execution_prompt=body.prompt(view.angle),
            media=ImageMediaInput(references=[
                MediaReference(file_id=ref.file_id, media_kind="image", ordinal=index)
                for index, ref in enumerate(body.references)
            ]) if body.references else None,
            operation_input=ImageGenerationOperationInput(target_ratio="1:1"),
        ),
    )

"""校验生成请求，并通过唯一任务维护入口提交执行。"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Protocol
from types import SimpleNamespace

from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts.generation import GenerationCommand, GenerationDelivery, ResolvedGenerationSnapshot
from app.core.contracts.text_generation import TEXT_CHAT_PUBLIC_FIELD
from app.core.contracts.task import OperationSource, TaskExecutionMode, TaskStatus
from app.core.contracts.generation import GenerationTargetKind
from app.core.integrations.media_validation import validate_media_parameters
from app.models.llm import Model, ModelCategoryKey, Provider
from app.services.llm.provider_resolver import resolve_provider_config_from_provider
from app.services.llm.task_execution import freeze_generation_config
from app.services.generation.submission.capabilities import GenerationCapabilityRegistry, generation_capability_registry
from app.services.generation.task_snapshot import split_snapshot
from app.services.task_service import TaskService
from app.services.task_sources import resolve_task_sources


class GenerationEntityGate(Protocol):
    """校验命令中的实体与媒体，并生成不携带 ORM 实体的输入快照。"""

    async def validate(self, db: AsyncSession, command: GenerationCommand) -> ResolvedGenerationSnapshot:
        """返回已验证的生成输入。"""


@dataclass(frozen=True)
class GenerationAccepted:
    """返回任务身份，以及受理时实际解析的模型身份。"""

    task_id: str
    model_id: str
    status: TaskStatus = TaskStatus.queued


class GenerationSubmitter:
    """只负责生成请求校验与输入编排，任务生命周期由 TaskService 管理。"""

    def __init__(
        self, *, entity_gate: GenerationEntityGate,
        operation_source: OperationSource = OperationSource.user,
        capability_registry: GenerationCapabilityRegistry = generation_capability_registry,
    ) -> None:
        """注入实体门禁和允许的生成组合。"""
        self._entity_gate = entity_gate
        self._operation_source = operation_source
        self._capability_registry = capability_registry

    async def submit_async(self, db: AsyncSession, command: GenerationCommand, *, retry_of_task_id: str | None = None, receipt: dict | None = None) -> GenerationAccepted:
        """在调用方事务中创建任务与输入关系，不额外维护投递表或执行状态。"""
        self._capability_registry.require_supported(
            operation=command.operation, delivery=command.delivery, target_kind=command.target.kind,
        )
        if command.delivery is not GenerationDelivery.async_polling:
            raise ValueError("submit_async requires async_polling delivery")
        snapshot = await self._entity_gate.validate(db, command)
        return await self.persist_async_task(db=db, command=command, snapshot=snapshot, retry_of_task_id=retry_of_task_id, receipt=receipt)

    async def persist_async_task(
        self, *, db: AsyncSession, command: GenerationCommand, snapshot: ResolvedGenerationSnapshot, retry_of_task_id: str | None = None, receipt: dict | None = None,
    ) -> GenerationAccepted:
        """媒体任务受理时冻结有效执行配置；保留画布运行已固定的更早依据。"""
        frozen = snapshot.execution_config
        if frozen:
            model_name, provider_id, provider_key = frozen.model_name, frozen.provider_id, frozen.provider_key
        else:
            model = await db.get(Model, snapshot.model_id)
            provider = await db.get(Provider, model.provider_id) if model is not None else None
            if model is None or provider is None:
                raise HTTPException(status_code=422, detail="generation_model_unavailable")
            config = resolve_provider_config_from_provider(provider=provider, category=ModelCategoryKey(command.modality.value))
            model_name, provider_id, provider_key = model.name, provider.id, config.provider_key
            if command.modality.value in {"image", "video"}:
                frozen = freeze_generation_config(model, provider, config)
                snapshot = snapshot.model_copy(update={"execution_config": frozen})
        if frozen:
            try:
                validate_media_parameters(
                    frozen, snapshot.operation_input, snapshot.media, snapshot.execution_prompt,
                    canvas_submission=snapshot.canonical_target.kind == GenerationTargetKind.canvas_node,
                    image_purpose="asset_image" if snapshot.canonical_target.kind in (
                        GenerationTargetKind.asset_image_slot, GenerationTargetKind.actor_portrait, GenerationTargetKind.appearance_candidate, GenerationTargetKind.library_appearance_candidate,
                    ) else "video_reference",
                )
            except ValueError as exc:
                raise HTTPException(status_code=422, detail=str(exc)) from exc
        mode = TaskExecutionMode.direct
        if command.operation.value == "video_generation" or (
            command.operation.value == "image_generation" and provider_key in {"vidu", "kling"}
        ):
            mode = TaskExecutionMode.remote
        data, target_type, target_id, inputs = split_snapshot(snapshot)
        data.update(model_name=model_name, provider_key=provider_key)
        if command.candidate_appearance is not None:
            # 继续调整只带回外貌，不把本次建议当作下一次的外貌要求。
            data["candidate_appearance"] = command.candidate_appearance
            if command.candidate_actor:
                data["candidate_actor"] = command.candidate_actor.model_dump()
            if command.candidate_view:
                data["candidate_view"] = command.candidate_view.model_dump()
            if command.candidate_purposes:
                data["candidate_purposes"] = command.candidate_purposes
        if receipt is not None:
            data["asset_image_request"] = receipt
        kind = command.operation.value
        public_text_field = (TEXT_CHAT_PUBLIC_FIELD if kind == "text_chat" and target_type == "canvas_node"
                             and frozen and frozen.text_response_mode == "streaming" else None)
        if snapshot.canonical_target.kind == GenerationTargetKind.appearance_candidate:
            project_id = target_id
            # 出处只供历史回查，角色后来移除不影响执行和归档。
            if command.source_character_id:
                data["source_character_id"] = command.source_character_id
        elif snapshot.canonical_target.kind in (GenerationTargetKind.asset_image_slot, GenerationTargetKind.actor_portrait):
            # 导航可省略项目。受理依据是已锁定的实际资产。
            from app.services.studio.entity_specs import entity_spec
            spec = entity_spec("actor" if command.target.kind == GenerationTargetKind.actor_portrait else command.target.asset_type)
            asset = await db.get(spec.model, command.target.entity_id)
            project_id = asset.project_id
            if target_type == "actor_portrait":
                from app.services.studio.portrait_comparison import portrait_basis
                data["portrait_basis"] = await portrait_basis(db, asset)
        else:
            source = (await resolve_task_sources(db, [SimpleNamespace(
                id="submission", target_type=target_type, target_id=target_id,
                target_parent_id=data.get("target_parent_id"),
            )])).get("submission")
            project_id = source.project_id if source else None
        task = await TaskService(db).submit(
            operation_source=self._operation_source, kind=kind, snapshot=data, title=kind, target_type=target_type, target_id=target_id,
            expected_target_version=snapshot.expected_version_id, provider_id=provider_id, public_text_field=public_text_field,
            execution_mode=mode, inputs=inputs, project_id=project_id, retry_of_task_id=retry_of_task_id,
        )
        if command.request.asset_references is not None:
            from app.services.studio.resource_references import validate_resource_references
            await validate_resource_references(db, command.target.asset_type, project_id,
                [ref.model_dump(exclude_none=True) for ref in command.request.asset_references])
        return GenerationAccepted(task_id=task.id, model_id=snapshot.model_id, status=TaskStatus(task.status))

"""固定媒体资源的统一生成任务入口。

路由是业务 Binder：仅由路径派生目标、模态、operation 与交付方式，避免
客户端同时维护请求体目标和 URL 目标两份事实来源。
"""

from __future__ import annotations

from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Header, Path, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts.generation import GenerationCommand, GenerationDelivery, GenerationModality, GenerationOperation, GenerationSubmitRequest, GenerationTarget, GenerationTargetKind
from app.api.tenant import get_tenant_db
from app.schemas.common import ApiResponse, created_response, success_response
from app.schemas.task import TaskCreatedRead, TaskOutputRead
from app.services.studio.appearance_assistance import AppearanceAssistanceRequest, submit_assistance
from app.services.studio.appearance_candidates import (
    AppearanceCandidateRequest, CandidateBatchRead, CandidateRound, ProjectAppearanceCandidateRequest,
    candidate_rounds, submit_appearance_candidate,
)
from app.services.studio.appearance_receipts import recover_appearance, retry_appearance
from app.services.studio.asset_image_tasks import submit_asset_image_task
from app.services.studio.portrait_delivery import recover_portrait

router = APIRouter()


RequestIdentity = Annotated[str | None, Header(alias="Idempotency-Key", min_length=1, max_length=128)]


async def _submit_asset_slot(
    db: AsyncSession, target: GenerationTarget, body: GenerationSubmitRequest, request_id: str | None,
) -> ApiResponse[TaskCreatedRead]:
    """绑定路径上的图片槽位，交业务服务受理。"""
    command = GenerationCommand(modality=GenerationModality.image, operation=GenerationOperation.image_generation,
                                delivery=GenerationDelivery.async_polling, target=target, request=body)
    return created_response(await submit_asset_image_task(db, command, request_id))


@router.post(
    "/actors/{actor_id}/slots/{slot_id}/tasks",
    response_model=ApiResponse[TaskCreatedRead],
    status_code=status.HTTP_201_CREATED,
    summary="查回旧演员档案照任务",
    include_in_schema=False,
)
async def submit_actor_image_generation_task(
    actor_id: str,
    slot_id: int,
    body: GenerationSubmitRequest,
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
    idempotency_key: RequestIdentity = None,
) -> ApiResponse[TaskCreatedRead]:
    """停写后仅允许原发起人凭相同提交标识及参数查回已有任务。新提交请使用外貌候选或指定演员补图。"""
    return await _submit_asset_slot(
        db,
        target=GenerationTarget(kind=GenerationTargetKind.asset_image_slot, entity_id=actor_id, slot_id=str(slot_id), asset_type="actor"),
        body=body, request_id=idempotency_key,
    )


@router.post(
    "/characters/{character_id}/slots/{slot_id}/tasks",
    response_model=ApiResponse[TaskCreatedRead],
    status_code=status.HTTP_201_CREATED,
    summary="查回旧角色档案照任务",
    include_in_schema=False,
)
async def submit_character_image_generation_task(
    character_id: str,
    slot_id: int,
    body: GenerationSubmitRequest,
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
    idempotency_key: RequestIdentity = None,
) -> ApiResponse[TaskCreatedRead]:
    """停写后仅允许原发起人凭相同提交标识及参数查回已有任务。有效槽位的新请求返回 409。"""
    return await _submit_asset_slot(
        db,
        target=GenerationTarget(kind=GenerationTargetKind.asset_image_slot, entity_id=character_id, slot_id=str(slot_id), asset_type="character"),
        body=body, request_id=idempotency_key,
    )


@router.post(
    "/assets/{asset_type}/{asset_id}/slots/{slot_id}/tasks",
    response_model=ApiResponse[TaskCreatedRead],
    status_code=status.HTTP_201_CREATED,
    summary="提交资产图片任务",
)
async def submit_asset_image_generation_task(
    asset_type: Literal["prop", "scene", "costume"],
    asset_id: str,
    slot_id: int,
    body: GenerationSubmitRequest,
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
    idempotency_key: RequestIdentity = None,
) -> ApiResponse[TaskCreatedRead]:
    """绑定道具、场景或服装图片槽位；资产类型仅用于受限路径匹配。"""
    return await _submit_asset_slot(
        db,
        target=GenerationTarget(kind=GenerationTargetKind.asset_image_slot, entity_id=asset_id, slot_id=str(slot_id), asset_type=asset_type),
        body=body, request_id=idempotency_key,
    )


@router.post("/appearance-tasks/{task_id}/delivery", operation_id="recover_portrait_delivery")
async def recover_portrait_delivery(
    task_id: Annotated[str, Path(pattern="^[a-f0-9]{32}$")],
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[TaskOutputRead]:
    """仅向原演员补交已归档的单张图片。旧演员沿用原槽位和版本，角色档案照不补交。"""
    return success_response(await recover_portrait(db, task_id))


@router.post("/appearance-tasks/{task_id}/archive", operation_id="recover_appearance_archive", status_code=status.HTTP_201_CREATED)
async def recover_appearance_archive(
    task_id: Annotated[str, Path(pattern="^[a-f0-9]{32}$")],
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[TaskCreatedRead]:
    """仅取回已生成的外貌、定妆照或旧人像原图。旧角色只归档。重复提交查回同一归档操作，不创建新的提供方任务。"""
    return created_response(await recover_appearance(db, task_id))


@router.post("/appearance-tasks/{task_id}/retry", operation_id="retry_appearance_task", status_code=status.HTTP_201_CREATED)
async def retry_appearance_task(
    task_id: Annotated[str, Path(pattern="^[a-f0-9]{32}$")],
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[TaskCreatedRead]:
    """仅重试原任务对应的单张失败图片，重复调用查回同一后继任务。"""
    return created_response(await retry_appearance(db, task_id))


@router.post("/actor-portraits/{actor_id}", operation_id="submit_actor_portrait", status_code=status.HTTP_201_CREATED)
async def submit_actor_portrait(
    actor_id: str, body: AppearanceCandidateRequest, project_id: str | None = None,
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
    idempotency_key: RequestIdentity = None,
) -> ApiResponse[CandidateBatchRead]:
    """明确给当前项目或库的指定演员追加档案照。每个视角归档后独立交付，不预建位置。"""
    return created_response(await submit_appearance_candidate(db, project_id, body, portrait_actor_id=actor_id, request_id=idempotency_key))


@router.get("/appearance-candidates/{creation_id}/rounds", operation_id="list_candidate_rounds")
async def list_candidate_rounds(
    creation_id: Annotated[str, Path(pattern="^[a-f0-9]{32}$")], project_id: str | None = None,
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[list[CandidateRound]]:
    """按发起次序从新到旧找回本人可读的候选批次。省略项目时仅查库。"""
    return success_response(await candidate_rounds(db, project_id, creation_id))


@router.post(
    "/projects/{project_id}/appearance-candidates",
    response_model=ApiResponse[CandidateBatchRead],
    status_code=status.HTTP_201_CREATED,
    operation_id="submit_appearance_candidate",
)
async def create_project_candidate(
    project_id: str, body: ProjectAppearanceCandidateRequest,
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
    idempotency_key: RequestIdentity = None,
) -> ApiResponse[CandidateBatchRead]:
    """在项目范围生成待挑选的图片，不预建演员或图片成员。"""
    return created_response(await submit_appearance_candidate(db, project_id, body, request_id=idempotency_key))


@router.post(
    "/library/appearance-candidates",
    response_model=ApiResponse[CandidateBatchRead],
    status_code=status.HTTP_201_CREATED,
    operation_id="submit_library_appearance_candidate",
)
async def create_library_candidate(
    body: AppearanceCandidateRequest,
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
    idempotency_key: RequestIdentity = None,
) -> ApiResponse[CandidateBatchRead]:
    """在当前租户资产库生成私有候选，不接受客户端指定归属。"""
    return created_response(await submit_appearance_candidate(db, None, body, request_id=idempotency_key))


@router.post(
    "/projects/{project_id}/appearance-assistance", status_code=status.HTTP_201_CREATED,
    operation_id="submit_project_appearance_assistance",
)
async def project_assistance(
    project_id: str, body: AppearanceAssistanceRequest,
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
    idempotency_key: RequestIdentity = None,
) -> ApiResponse[TaskCreatedRead]:
    """在当前项目内主动请求一次外貌文字建议。"""
    return created_response(await submit_assistance(db, project_id, body, request_id=idempotency_key))


@router.post(
    "/library/appearance-assistance", status_code=status.HTTP_201_CREATED,
    operation_id="submit_library_appearance_assistance",
)
async def library_assistance(
    body: AppearanceAssistanceRequest,
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
    idempotency_key: RequestIdentity = None,
) -> ApiResponse[TaskCreatedRead]:
    """仅在获准的资产库创建范围请求私有文字建议。"""
    return created_response(await submit_assistance(db, None, body, request_id=idempotency_key))

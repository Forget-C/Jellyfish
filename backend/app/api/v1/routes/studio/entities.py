"""统一实体 CRUD：actor/character/scene/prop/costume。"""

from __future__ import annotations

from uuid import UUID
from typing import Any, Literal

from fastapi import Request, APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession
from pydantic import BaseModel, Field

from app.api.tenant import get_tenant_db
from app.schemas.common import ApiResponse, PaginatedData, created_response, empty_response, paginated_response, success_response
from app.schemas.studio.entity_existence import (
    EntityNameExistenceCheckRequest,
    EntityNameExistenceCheckResponse,
)
from app.schemas.studio.cast import ActorCopyFields, ActorLibraryReceipt, ActorLibraryUpdate
from app.schemas.studio.cast_images import ActorImageRead, ActorPhotoRemoval
from app.schemas.studio.cast import ActorCreate, ActorDerive, ActorUpdate, CastRemoval, CharacterCreate, CharacterUpdate
from app.schemas.studio.profile_images import ProfileImageChoice, ReviewedProfileImage
from app.schemas.studio.assets import CharacterImageRead
from app.schemas.studio.image_sources import CandidateAdoption, ImageSourceRequest
from app.schemas.studio.assets import SceneCreate, SceneUpdate, PropCreate, PropUpdate, CostumeCreate, CostumeUpdate
from app.schemas.task import TaskCreatedRead
from app.services.one_shot_agents import AssetAnalysisRequest
from app.services.studio.asset_access import require_asset_scope
from app.services.studio.project_access import require_project
from app.services.studio.entities import StudioEntitiesService
from app.core.contracts.asset_prompts import AssetPromptReference

router = APIRouter()


class ActorNameSuggestion(BaseModel):
    suggestion: str
    conflict_id: str | None


@router.get("/actor/name/suggestion", operation_id="suggest_actor_name")
async def suggest_actor_name(
    name: str, project_id: str | None = None, exclude_id: str | None = None,
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[ActorNameSuggestion]:
    """核对目标项目或资产库中的演员名称，编辑时可排除当前演员。"""
    from app.services.studio import entity_crud
    result = await entity_crud.suggest_actor_name(db, name, project_id, exclude_id)
    return success_response(ActorNameSuggestion.model_validate(result))


@router.post("/actor/{entity_id}/derive", operation_id="derive_actor", status_code=201)
async def derive_actor(
    entity_id: str, body: ActorDerive, db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[dict[str, Any]]:
    """在原演员所属范围新建演员，仅记录直接衍生出处。"""
    from app.services.studio.entity_crud import create_entity
    return created_response(await create_entity(
        db, entity_type="actor", body=body.model_dump(exclude={"expected_profile_images", "expected_actor_fields"}),
        derived_fields=body.expected_actor_fields,
        derived_from=entity_id, derived_images=body.expected_profile_images,
    ))


@router.get("/drafts/access", operation_id="check_person_draft_access")
async def check_person_draft_access(
    action: Literal["create", "update"], project_id: str | None = None,
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[str | None]:
    """核实人物草稿目标范围的读写资格，返回项目实例标识。已有档案仍需单独重读。"""
    if project_id is None:
        await require_asset_scope(db, None, action)
        return success_response(None)
    project = await require_project(db, project_id, "read")
    await require_project(db, project_id, action)
    return success_response(project.draft_instance_id)


@router.post("/character/{entity_id}/profile-images", operation_id="choose_character_profile_image",
             include_in_schema=False,
             responses={409: {"model": ApiResponse[None], "description": "角色档案照已停写"}})
async def add_profile_image(
    entity_id: str, body: ProfileImageChoice, db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[CharacterImageRead]:
    """旧补选入口已停写。请维护演员档案照、保存长期参考或管理定妆照。"""
    from app.services.studio.profile_images import choose_profile_image
    return success_response(await choose_profile_image(db, entity_id))


class DefaultActorRequest(BaseModel):
    """明确传 null 解除选角，省略字段不生效。"""

    request_id: UUID | None = Field(None, description="同一次提交重试时沿用，改动内容请重新分配")
    actor_id: str | None = Field(..., min_length=1, max_length=64)
    expected_actor_id: str | None = Field(..., min_length=1, max_length=64, description="编辑前的选角，null 表示未选角")


@router.put("/character/{entity_id}/default-actor", operation_id="set_character_default_actor")
async def set_character_default_actor(
    entity_id: str, body: DefaultActorRequest, db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[None]:
    """指定或解除本项目演员，不修改角色设定、照片或来源。携带 request_id 重试只确认原操作，当前人选以角色详情为准。"""
    from app.services.studio.entity_crud import set_default_actor
    await set_default_actor(db, entity_id, **body.model_dump(exclude_unset=True))
    return empty_response()


@router.post(
    "/{entity_type}/{entity_id}/analysis/tasks",
    response_model=ApiResponse[TaskCreatedRead],
    status_code=status.HTTP_201_CREATED,
    operation_id="create_asset_analysis_task",
)
async def create_asset_analysis_task(
    entity_type: Literal["actor", "scene", "prop", "costume"], entity_id: str,
    body: AssetAnalysisRequest, db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[TaskCreatedRead]:
    """分析编辑器中的资产描述并返回任务回执。"""
    receipt = await StudioEntitiesService(db).create_analysis_task(entity_type, entity_id, body)
    return created_response(receipt)


@router.post("/{entity_type}/image-source", response_model=ApiResponse[dict[str, Any]], status_code=201,
             responses={409: {"model": ApiResponse[None], "description": "角色档案照已停写或请求与已有记录冲突"}},
             summary="从上传图片或资产库创建独立图片来源对象")
async def create_image_source_entity(
    request: Request, entity_type: str, body: ImageSourceRequest, db: AsyncSession = Depends(get_tenant_db, scope="function"),
):
    from app.services.studio.image_sources import create_image_source
    result = await create_image_source(db, entity_type=entity_type, request=body)
    if entity_type == "actor" and result.get("origin") == "created" and body.images:
        if observe := getattr(request.app.state, "trace_person", None):
            observe("candidate_actor", actor_id=result["id"],
                    file_id=body.images[0].file_id if len(body.images) == 1 else body.primary_file_id)
    return created_response(result)


@router.post("/actor/{entity_id}/candidate-photos", operation_id="adopt_candidate_photos",
             status_code=status.HTTP_201_CREATED)
async def adopt_candidate_photos(
    entity_id: str, body: CandidateAdoption, db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[list[ActorImageRead]]:
    """将同范围候选、旧角色或其他演员的归档结果整组补入指定演员，仅补空缺选择。同一请求重放只读原成员。"""
    from app.services.studio import candidate_adoption
    return created_response(await candidate_adoption.adopt_candidate_photos(db, entity_id, body))


class LibraryCopyRequest(BaseModel):
    """独立入库时可指定副本名称，演员预览后提交已核对的档案照。"""

    request_id: UUID | None = Field(None, description="演员入库重试沿用同一标识，删除后主动重新入库需换新标识。")
    expected_actor_fields: ActorCopyFields | None = Field(
        None, description="提交项目演员已选外貌、标签和自身风格的保存原值。"
    )
    expected_profile_images: list[ReviewedProfileImage] | None = Field(
        None, description="新建演员副本须提交核对过的外貌或档案照。找回已有副本可省略。"
    )

    name: str | None = Field(None, min_length=1, max_length=255)


class AdoptReferenceMainRequest(BaseModel):
    """明确采用一张参考图片作为独立主图。"""

    reference: AssetPromptReference


@router.post("/{entity_type}/{entity_id}/adopt-reference-main", response_model=ApiResponse[dict[str, Any]],
             responses={409: {"model": ApiResponse[None], "description": "角色档案照已停写或请求与已有记录冲突"}},
             summary="采用参考图的独立副本作为对象主图")
async def adopt_entity_reference_main(
    entity_type: str, entity_id: str, body: AdoptReferenceMainRequest,
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[dict[str, Any]]:
    from app.services.studio.resource_image_copies import adopt_reference_main
    return success_response(await adopt_reference_main(db, entity_type=entity_type, entity_id=entity_id,
        reference=body.reference.model_dump(exclude_none=True)))


@router.post("/{entity_type}/{entity_id}/publish-to-library", response_model=ApiResponse[dict[str, Any]],
             responses={409: {"model": ApiResponse[None], "description": "制作角色直接入库已停用或副本核对冲突"}},
             status_code=status.HTTP_201_CREATED, summary="将项目对象独立复制到资产库")
async def publish_entity_to_library(
    entity_type: str, entity_id: str, body: LibraryCopyRequest,
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[dict[str, Any]]:
    from app.services.studio.library_copies import publish_to_library
    payload = await publish_to_library(
        db, entity_type=entity_type, entity_id=entity_id, name=body.name, request_id=body.request_id,
        expected_profile_images=body.expected_profile_images, expected_actor_fields=body.expected_actor_fields,
    )
    return created_response(payload)


@router.post(
    "/existence-check",
    response_model=ApiResponse[EntityNameExistenceCheckResponse],
    summary="批量检测资产名称是否存在（模糊匹配，不分页）",
)
async def check_entity_names_existence(
    body: EntityNameExistenceCheckRequest,
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[EntityNameExistenceCheckResponse]:
    service = StudioEntitiesService(db)
    data = await service.check_names_existence(
        project_id=body.project_id,

        character_names=body.character_names,
        prop_names=body.prop_names,
        scene_names=body.scene_names,
        costume_names=body.costume_names,
    )
    return success_response(EntityNameExistenceCheckResponse.model_validate(data))


@router.get("/{entity_type}", response_model=ApiResponse[PaginatedData[dict[str, Any]]], summary="统一实体列表（分页）")
async def list_entities(
    entity_type: str,
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
    project_id: str | None = Query(None, description="所属项目；不传时仅查询共享资产"),
    q: str | None = Query(None, description="关键字，过滤 name/description"),
    exact_name: str | None = Query(None, description="按数据库名称规则匹配同名对象"),
    imported_actor_id: str | None = Query(None, description="仅查询项目从指定库演员直接导入的副本"),
    source: list[Literal["created", "library", "upload", "project", "role_conversion"]] | None = Query(
        None, description="卡片来源，多个值取并集",
    ),
    has_cover: bool | None = Query(None, description="是否有可解析的已保存封面引用"),
    style: str | None = Query(None, description="题材/风格（单值）"),
    visual_style: str | None = Query(None, description="画面表现形式（单值：真人/动漫）"),
    order: str | None = Query(None),
    is_desc: bool = Query(False),
    page: int = Query(1, ge=1),
    page_size: int = Query(10, ge=1, le=100),
) -> ApiResponse[PaginatedData[dict[str, Any]]]:
    service = StudioEntitiesService(db)
    payload, total = await service.list_entities(
        entity_type=entity_type,
        project_id=project_id,
        q=q,
        exact_name=exact_name,
        imported_actor_id=imported_actor_id,
        source=source,
        has_cover=has_cover,
        style=style,
        visual_style=visual_style,
        order=order,
        is_desc=is_desc,
        page=page,
        page_size=page_size,
    )
    return paginated_response(payload, page=page, page_size=page_size, total=total)


@router.post("/{entity_type}", response_model=ApiResponse[dict[str, Any]], status_code=status.HTTP_201_CREATED,
             responses={409: {"model": ApiResponse[None], "description": "角色档案照已停写或请求与已有记录冲突"}}, summary="统一创建实体")
async def create_entity(
    entity_type: str,
    body: ActorCreate | CharacterCreate | SceneCreate | PropCreate | CostumeCreate,
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[dict[str, Any]]:
    """解析分类请求，交由业务服务验证路径类别并处理实体。"""
    service = StudioEntitiesService(db)
    payload = await service.create_entity(entity_type=entity_type, body=body.model_dump(exclude_unset=True))
    return created_response(payload)


@router.get("/{entity_type}/{entity_id}", response_model=ApiResponse[dict[str, Any]], summary="统一获取实体")
async def get_entity(entity_type: str, entity_id: str, db: AsyncSession = Depends(get_tenant_db, scope="function")) -> ApiResponse[dict[str, Any]]:
    service = StudioEntitiesService(db)
    payload = await service.get_entity(entity_type=entity_type, entity_id=entity_id)
    return success_response(payload)


@router.patch("/{entity_type}/{entity_id}", response_model=ApiResponse[dict[str, Any]], summary="统一更新实体")
async def update_entity(
    entity_type: str,
    entity_id: str,
    body: ActorUpdate | CharacterUpdate | SceneUpdate | PropUpdate | CostumeUpdate,
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[dict[str, Any]]:
    """解析分类请求，交由业务服务验证路径类别并处理实体。"""
    service = StudioEntitiesService(db)
    payload = await service.update_entity(entity_type=entity_type, entity_id=entity_id, body=body.model_dump(exclude_unset=True))
    return success_response(payload)


@router.get("/{entity_type}/{entity_id}/removal", operation_id="inspect_cast_removal")
async def inspect_cast_removal(
    entity_type: Literal["actor", "character"], entity_id: str,
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[CastRemoval]:
    """确认前核对演员或角色的删除范围。"""
    from app.services.studio.cast_removal import inspect_removal
    return success_response(await inspect_removal(db, entity_type, entity_id))


@router.delete("/{entity_type}/{entity_id}", response_model=ApiResponse[None], responses={409: {"model": ApiResponse[None], "description": "来源仍被长期参考使用，请先更换或解除参考"}}, summary="统一删除实体")
async def delete_entity(
    entity_type: str, entity_id: str, review: str | None = Query(None, pattern="^[a-f0-9]{64}$"),
    db: AsyncSession = Depends(get_tenant_db, scope="function")) -> ApiResponse[None]:
    service = StudioEntitiesService(db)
    await service.delete_entity(entity_type=entity_type, entity_id=entity_id, review=review)
    return empty_response()


@router.get(
    "/{entity_type}/{entity_id}/images",
    response_model=ApiResponse[PaginatedData[dict[str, Any]]],
    summary="统一实体图片列表（分页）",
)
async def list_entity_images(
    entity_type: str,
    entity_id: str,
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
    order: str | None = Query(None),
    is_desc: bool = Query(False),
    page: int = Query(1, ge=1),
    page_size: int = Query(10, ge=1, le=100),
) -> ApiResponse[PaginatedData[dict[str, Any]]]:
    service = StudioEntitiesService(db)
    payload, total = await service.list_entity_images(
        entity_type=entity_type,
        entity_id=entity_id,
        order=order,
        is_desc=is_desc,
        page=page,
        page_size=page_size,
    )
    return paginated_response(payload, page=page, page_size=page_size, total=total)


@router.post(
    "/{entity_type}/{entity_id}/images",
    response_model=ApiResponse[dict[str, Any]],
    status_code=status.HTTP_201_CREATED,
    summary="统一创建实体图片",
    description="追加演员档案照仅补空缺主图和视角默认图，传入选择标记不覆盖已有选择。演员可传 request_id（UUID），原样重试只读原成员。",
    responses={409: {"model": ApiResponse[None], "description": "角色档案照已停写、提交内容已改变或原成员已移除"}},
)
async def create_entity_image(
    entity_type: str,
    entity_id: str,
    body: dict[str, Any],
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[dict[str, Any]]:
    service = StudioEntitiesService(db)
    payload = await service.create_entity_image(entity_type=entity_type, entity_id=entity_id, body=body)
    return created_response(payload)


@router.patch(
    "/{entity_type}/{entity_id}/images/{image_id}",
    response_model=ApiResponse[dict[str, Any]],
    responses={409: {"model": ApiResponse[None], "description": "角色档案照已停写或来源仍被长期参考使用，请先更换或解除参考"}},
    summary="统一更新实体图片",
    description=("演员档案照设置 is_primary 或 is_view_default 须单独提交，附 expected_choice 对象，"
                 "含目标原 file_id、view_angle 和对应原选择 primary 或 view_default 的成员 ID，缺选择用 null。"
                 "仅演员档案照可单独校正 view_angle 为 FRONT、LEFT、TOP 或 BACK。"
                 "同时提交 expected 对象，含原 file_id、原 view_angle、原视角默认成员 ID source_default "
                 "和目标视角默认成员 ID target_default，缺默认用 null。原件或选择变化返回 409。"),
)
async def update_entity_image(
    entity_type: str,
    entity_id: str,
    image_id: int,
    body: dict[str, Any],
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[dict[str, Any]]:
    service = StudioEntitiesService(db)
    payload = await service.update_entity_image(
        entity_type=entity_type,
        entity_id=entity_id,
        image_id=image_id,
        body=body,
    )
    return success_response(payload)


@router.get("/actor/{entity_id}/images/{image_id}/removal", operation_id="inspect_actor_photo_removal")
async def inspect_actor_photo_removal(
    entity_id: str, image_id: int, db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[ActorPhotoRemoval]:
    """预览移除档案照的范围，提交时须携带本次核对结果。"""
    from app.services.studio.actor_photo_removal import inspect_photo
    return success_response(await inspect_photo(db, entity_id, image_id))


@router.delete(
    "/{entity_type}/{entity_id}/images/{image_id}",
    response_model=ApiResponse[None],
    responses={409: {"model": ApiResponse[None], "description": "角色档案照已停写、存在依赖或档案照移除范围未经核对"}},
    summary="统一删除实体图片",
)
async def delete_entity_image(
    entity_type: str,
    entity_id: str,
    image_id: int,
    review: str | None = Query(None, description="演员档案照必填移除核对值"),
    db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[None]:
    service = StudioEntitiesService(db)
    await service.delete_entity_image(entity_type=entity_type, entity_id=entity_id, image_id=image_id, review=review)
    return empty_response()


@router.post("/actor/{entity_id}/update-library-copy", operation_id="update_actor_library_copy")
async def update_actor_library_copy(
    entity_id: str, body: ActorLibraryUpdate, db: AsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[ActorLibraryReceipt]:
    """按双方核对过的演员字段及所选追加照片更新直接入库或导入关系中的另一端，返回提交及目标标识。"""
    from app.services.studio import library_copies
    return success_response(await library_copies.update_actor_library_copy(db, entity_id, body))

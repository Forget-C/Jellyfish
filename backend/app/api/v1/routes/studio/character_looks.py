"""项目角色定妆照。"""
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Form, Request, UploadFile

from app.api.tenant import get_tenant_db
from app.core.tenant_access import TenantAsyncSession
from app.schemas.studio.character_looks import (
    ConfirmLookRegeneration, LookRegenerationPreview, AdoptLookOutput, LookProfile, LookAngleCorrection, LookViewAngle, LookImageSelection,
)
from app.schemas.studio.cast_images import ActorImageRead
from app.schemas.task import TaskCreatedRead, TaskOutputRead
from app.services.studio.portrait_delivery import recover_portrait
from app.schemas.studio.character_looks import CastingDifference, DeriveLook, GenerateLook, LookRemoval, PreferredLookChoice, PrepareLook, ProfileLook
from app.services.studio.look_generation import regenerate_look, adopt_look_output, generation_looks, prepare_look, submit_look
from app.schemas.common import ApiResponse, success_response
from app.schemas.studio.character_looks import (
    ReplaceBorrowedLook, BorrowedLookRead, BorrowLookImage, CharacterLookPatch, CharacterLookRead, ConfirmLookUploads, LookActorChoice, LookImageRead, LookUploadBatch,
)
from app.services.studio.character_looks import (
    casting_differences, create_look, list_looks, record_look_actor, retain_look_image, select_look_image, set_preferred_look, update_look,
)
from app.services.studio.look_borrowing import borrow_image, borrowed_images, release_image
from app.services.studio.look_derivation import derive_look, adopt_profile
from app.services.studio.look_removal import correct_look_angle, remove_look, remove_look_image
from app.services.studio.look_uploads import append_uploads, confirm_uploads, create_profile_look, stage_upload

router = APIRouter(prefix="/character/{character_id}/looks")


@router.get("", operation_id="list_character_looks")
async def read_looks(
    character_id: str, include_pending: bool = False, db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[list[CharacterLookRead]]:
    """列出当前角色的定妆照和有效图片。"""
    if include_pending:
        return success_response(await generation_looks(db, character_id))
    return success_response(await list_looks(db, character_id))


@router.post("/from-profile", operation_id="create_profile_look")
async def from_profile(
    character_id: str, body: ProfileLook, db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[CharacterLookRead]:
    """将已选项目演员的一张档案照作为独立套内成员。"""
    return success_response(await create_profile_look(db, character_id, body))


@router.put("/preferred", operation_id="set_preferred_character_look")
async def prefer_look(
    character_id: str, choice: PreferredLookChoice, db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[bool]:
    """设置或取消角色列表展示的常用造型。"""
    return success_response(await set_preferred_look(db, character_id, choice))


@router.get("/borrowed", operation_id="list_borrowed_look_images")
async def read_borrowed(
    character_id: str, db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[list[BorrowedLookRead]]:
    """查看本角色借用的定妆图片。"""
    return success_response(await borrowed_images(db, character_id))


@router.post("/borrowed", operation_id="borrow_look_image")
async def borrow(
    character_id: str, body: BorrowLookImage, db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[bool]:
    """为目标角色保存同项目图片引用。"""
    await borrow_image(db, character_id, body)
    return success_response(True)


@router.put("/borrowed/{image_id}", operation_id="replace_borrowed_look_image")
async def replace_borrowed(
    character_id: str, image_id: str, body: ReplaceBorrowedLook,
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[bool]:
    """修改原图借用用途或替换为另一张明确图片，失败时保留原引用。"""
    await borrow_image(db, character_id, body, replace_id=image_id)
    return success_response(True)


@router.delete("/borrowed/{image_id}", operation_id="release_look_image")
async def release(
    character_id: str, image_id: str, db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[bool]:
    """仅解除该角色借用的指定图片。"""
    await release_image(db, character_id, image_id)
    return success_response(True)


@router.post("/prepare", operation_id="prepare_character_look")
async def prepare(
    character_id: str, body: PrepareLook, db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[CharacterLookRead]:
    """保存待生成的套名，空套不进入选图列表。"""
    return success_response(await prepare_look(db, character_id, body))


@router.post("/{look_id}/tasks", operation_id="generate_character_look")
async def generate(
    character_id: str, look_id: str, body: GenerateLook,
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[TaskCreatedRead]:
    """按当前角色、套别及角度发起生成。"""
    return success_response(await submit_look(db, character_id, look_id, body))


@router.post("", operation_id="create_character_look")
async def upload_look(
    character_id: str, file: UploadFile, request_id: UUID = Form(),
    name: str = Form(min_length=1, max_length=255), view_angle: LookViewAngle = Form(),
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[CharacterLookRead]:
    """以一张上传图建立定妆照，同次重试须保持原内容。"""
    return success_response(await create_look(db, character_id, str(request_id), name, view_angle, file))


@router.post("/uploads", operation_id="stage_character_look_upload")
async def upload_image(
    character_id: str, file: UploadFile, db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[UUID]:
    """上传一张待确认的造型图，返回与用户和角色绑定的回执。"""
    return success_response(await stage_upload(db, character_id, file))


@router.post("/confirm-uploads", operation_id="confirm_character_look_uploads")
async def confirm_images(
    character_id: str, body: ConfirmLookUploads, db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[CharacterLookRead]:
    """按用户确认的列表顺序发布已上传的造型图。"""
    return success_response(await confirm_uploads(db, character_id, body))


@router.post("/{look_id}/uploads", operation_id="append_character_look_uploads")
async def append_images(
    character_id: str, look_id: str, body: LookUploadBatch,
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[CharacterLookRead]:
    """向明确选定的已有套别补图，保留原有选择。"""
    return success_response(await append_uploads(db, character_id, look_id, body))

@router.patch("/{look_id}", operation_id="update_character_look")
async def edit_look(
    character_id: str, look_id: str, patch: CharacterLookPatch,
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[CharacterLookRead]:
    """局部更新当前角色指定套别的名称、造型说明或参考图片。"""
    return success_response(await update_look(db, character_id, look_id, patch))


@router.put("/{look_id}/images/{image_id}/selection/{choice}", operation_id="select_character_look_image")
async def choose_image(
    request: Request, character_id: str, look_id: str, image_id: str, choice: Literal["primary", "view-default"],
    body: LookImageSelection,
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[CharacterLookRead]:
    """设置套内主图或该成员实际视角的默认图。"""
    result = await select_look_image(db, character_id, look_id, image_id, choice, body)
    if observe := getattr(request.app.state, "trace_person", None):
        observe(choice, character_id=character_id, look_id=look_id, image_id=image_id)
    return success_response(result)


@router.put("/{look_id}/images/{image_id}/angle", operation_id="correct_character_look_angle")
async def correct_angle(
    character_id: str, look_id: str, image_id: str, body: LookAngleCorrection,
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[CharacterLookRead]:
    """校正套内成员视角，仅补选受影响的视角默认图。"""
    return success_response(await correct_look_angle(db, character_id, look_id, image_id, body))


@router.put("/{look_id}/images/{image_id}/actor", operation_id="record_character_look_actor")
async def record_actor(
    character_id: str, look_id: str, image_id: str, choice: LookActorChoice,
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[LookImageRead]:
    """为指定定妆照成员补记实际使用的项目演员。"""
    return success_response(await record_look_actor(db, character_id, look_id, image_id, choice.actor_id))


@router.delete("/{look_id}/images/{image_id}", operation_id="remove_character_look_image")
async def remove_image(
    character_id: str, look_id: str, image_id: str, confirmed: LookRemoval | None = None,
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[list[CharacterLookRead]]:
    """移除一个定妆照成员，保留原件，返回当前可用套别。"""
    return success_response(await remove_look_image(db, character_id, look_id, image_id, confirmed))


@router.post("/{look_id}/derive", operation_id="derive_character_look")
async def derive(
    request: Request, character_id: str, look_id: str, body: DeriveLook, db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[CharacterLookRead]:
    """将本角色造型中勾选的内容保存为独立套别。"""
    result = await derive_look(db, character_id, look_id, body)
    if observe := getattr(request.app.state, "trace_person", None):
        observe("prepare_remake" if body.remake_actor_id else "derive", source_look_id=look_id,
                character_id=result.character_id, look_id=result.id, actor_id=body.remake_actor_id)
    return success_response(result)


@router.get("/casting-differences", operation_id="list_casting_differences")
async def read_casting_differences(
    character_id: str, db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[list[CastingDifference]]:
    """按定妆图片列出当前选角差异与保留状态。"""
    return success_response(await casting_differences(db, character_id))


@router.put("/{look_id}/images/{image_id}/retain", operation_id="retain_character_look_image")
async def retain_image(
    character_id: str, look_id: str, image_id: str, choice: LookActorChoice,
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[CastingDifference]:
    """保留与当前选角不同的定妆照，不改变实际演员或原图。"""
    return success_response(await retain_look_image(db, character_id, look_id, image_id, choice.actor_id))


@router.post("/{look_id}/remove", operation_id="remove_character_look")
async def remove_set(
    character_id: str, look_id: str, confirmed: LookRemoval,
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[bool]:
    """核对确认时的范围，移除整套并保留原件。"""
    await remove_look(db, character_id, look_id, confirmed)
    return success_response(True)


@router.post("/{look_id}/tasks/{task_id}/delivery", operation_id="recover_look_delivery")
async def recover_look_delivery(
    character_id: str, look_id: str, task_id: str, file_id: str,
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[TaskOutputRead]:
    """核对原角色、套别与归档原件，仅补交同一张图。"""
    return success_response(await recover_portrait(db, task_id, look=(character_id, look_id, file_id)))


@router.post("/{look_id}/tasks/{task_id}/adopt", operation_id="adopt_look_output")
async def adopt_output(
    character_id: str, look_id: str, task_id: str, body: AdoptLookOutput,
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[bool]:
    """将原图另行采用到该角色其他套别，不改原任务交付记录。"""
    await adopt_look_output(db, character_id, look_id, task_id, body)
    return success_response(True)


@router.post("/{look_id}/profile", operation_id="adopt_look_profile")
async def to_profile(
    character_id: str, look_id: str, body: LookProfile,
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[ActorImageRead]:
    """仅采用所选成员作为项目演员档案照，保留原套和选角。"""
    return success_response(await adopt_profile(db, character_id, look_id, body))


@router.post("/{look_id}/tasks/{task_id}/regeneration/preview", operation_id="preview_look_regeneration")
async def preview_regeneration(
    character_id: str, look_id: str, task_id: str, mode: Literal["original", "latest", "retry"],
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[LookRegenerationPreview]:
    """核对新任务的目标、参数与实际参考，不发起生成。"""
    return success_response(await regenerate_look(db, character_id, look_id, task_id, mode))


@router.post("/{look_id}/tasks/{task_id}/regeneration", operation_id="submit_look_regeneration")
async def confirm_regeneration(
    character_id: str, look_id: str, task_id: str, mode: Literal["original", "latest", "retry"], body: ConfirmLookRegeneration,
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[TaskCreatedRead]:
    """重新核权并校验预览，独立提交一个视角。"""
    return success_response(await regenerate_look(db, character_id, look_id, task_id, mode, body))

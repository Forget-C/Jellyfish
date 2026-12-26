/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AdoptLookOutput } from '../models/AdoptLookOutput';
import type { ApiResponse_ActorImageRead_ } from '../models/ApiResponse_ActorImageRead_';
import type { ApiResponse_bool_ } from '../models/ApiResponse_bool_';
import type { ApiResponse_CastingDifference_ } from '../models/ApiResponse_CastingDifference_';
import type { ApiResponse_CharacterLookRead_ } from '../models/ApiResponse_CharacterLookRead_';
import type { ApiResponse_list_BorrowedLookRead__ } from '../models/ApiResponse_list_BorrowedLookRead__';
import type { ApiResponse_list_CastingDifference__ } from '../models/ApiResponse_list_CastingDifference__';
import type { ApiResponse_list_CharacterLookRead__ } from '../models/ApiResponse_list_CharacterLookRead__';
import type { ApiResponse_LookImageRead_ } from '../models/ApiResponse_LookImageRead_';
import type { ApiResponse_LookRegenerationPreview_ } from '../models/ApiResponse_LookRegenerationPreview_';
import type { ApiResponse_TaskCreatedRead_ } from '../models/ApiResponse_TaskCreatedRead_';
import type { ApiResponse_TaskOutputRead_ } from '../models/ApiResponse_TaskOutputRead_';
import type { ApiResponse_UUID_ } from '../models/ApiResponse_UUID_';
import type { Body_create_character_look } from '../models/Body_create_character_look';
import type { Body_stage_character_look_upload } from '../models/Body_stage_character_look_upload';
import type { BorrowLookImage } from '../models/BorrowLookImage';
import type { CharacterLookPatch } from '../models/CharacterLookPatch';
import type { ConfirmLookRegeneration } from '../models/ConfirmLookRegeneration';
import type { ConfirmLookUploads } from '../models/ConfirmLookUploads';
import type { DeriveLook } from '../models/DeriveLook';
import type { GenerateLook } from '../models/GenerateLook';
import type { LookActorChoice } from '../models/LookActorChoice';
import type { LookAngleCorrection } from '../models/LookAngleCorrection';
import type { LookImageSelection } from '../models/LookImageSelection';
import type { LookProfile } from '../models/LookProfile';
import type { LookRemoval } from '../models/LookRemoval';
import type { LookUploadBatch } from '../models/LookUploadBatch';
import type { PreferredLookChoice } from '../models/PreferredLookChoice';
import type { PrepareLook } from '../models/PrepareLook';
import type { ProfileLook } from '../models/ProfileLook';
import type { ReplaceBorrowedLook } from '../models/ReplaceBorrowedLook';
import type { CancelablePromise } from '../core/CancelablePromise';
import { OpenAPI } from '../core/OpenAPI';
import { request as __request } from '../core/request';
export class StudioCharacterLooksService {
    /**
     * Read Looks
     * 列出当前角色的定妆照和有效图片。
     * @returns ApiResponse_list_CharacterLookRead__ Successful Response
     * @throws ApiError
     */
    public static listCharacterLooks({
        characterId,
        includePending = false,
    }: {
        characterId: string,
        includePending?: boolean,
    }): CancelablePromise<ApiResponse_list_CharacterLookRead__> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/entities/character/{character_id}/looks',
            path: {
                'character_id': characterId,
            },
            query: {
                'include_pending': includePending,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Upload Look
     * 以一张上传图建立定妆照，同次重试须保持原内容。
     * @returns ApiResponse_CharacterLookRead_ Successful Response
     * @throws ApiError
     */
    public static createCharacterLook({
        characterId,
        formData,
    }: {
        characterId: string,
        formData: Body_create_character_look,
    }): CancelablePromise<ApiResponse_CharacterLookRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/entities/character/{character_id}/looks',
            path: {
                'character_id': characterId,
            },
            formData: formData,
            mediaType: 'multipart/form-data',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * From Profile
     * 将已选项目演员的一张档案照作为独立套内成员。
     * @returns ApiResponse_CharacterLookRead_ Successful Response
     * @throws ApiError
     */
    public static createProfileLook({
        characterId,
        requestBody,
    }: {
        characterId: string,
        requestBody: ProfileLook,
    }): CancelablePromise<ApiResponse_CharacterLookRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/entities/character/{character_id}/looks/from-profile',
            path: {
                'character_id': characterId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Prefer Look
     * 设置或取消角色列表展示的常用造型。
     * @returns ApiResponse_bool_ Successful Response
     * @throws ApiError
     */
    public static setPreferredCharacterLook({
        characterId,
        requestBody,
    }: {
        characterId: string,
        requestBody: PreferredLookChoice,
    }): CancelablePromise<ApiResponse_bool_> {
        return __request(OpenAPI, {
            method: 'PUT',
            url: '/api/v1/studio/entities/character/{character_id}/looks/preferred',
            path: {
                'character_id': characterId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Read Borrowed
     * 查看本角色借用的定妆图片。
     * @returns ApiResponse_list_BorrowedLookRead__ Successful Response
     * @throws ApiError
     */
    public static listBorrowedLookImages({
        characterId,
    }: {
        characterId: string,
    }): CancelablePromise<ApiResponse_list_BorrowedLookRead__> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/entities/character/{character_id}/looks/borrowed',
            path: {
                'character_id': characterId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Borrow
     * 为目标角色保存同项目图片引用。
     * @returns ApiResponse_bool_ Successful Response
     * @throws ApiError
     */
    public static borrowLookImage({
        characterId,
        requestBody,
    }: {
        characterId: string,
        requestBody: BorrowLookImage,
    }): CancelablePromise<ApiResponse_bool_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/entities/character/{character_id}/looks/borrowed',
            path: {
                'character_id': characterId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Replace Borrowed
     * 修改原图借用用途或替换为另一张明确图片，失败时保留原引用。
     * @returns ApiResponse_bool_ Successful Response
     * @throws ApiError
     */
    public static replaceBorrowedLookImage({
        characterId,
        imageId,
        requestBody,
    }: {
        characterId: string,
        imageId: string,
        requestBody: ReplaceBorrowedLook,
    }): CancelablePromise<ApiResponse_bool_> {
        return __request(OpenAPI, {
            method: 'PUT',
            url: '/api/v1/studio/entities/character/{character_id}/looks/borrowed/{image_id}',
            path: {
                'character_id': characterId,
                'image_id': imageId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Release
     * 仅解除该角色借用的指定图片。
     * @returns ApiResponse_bool_ Successful Response
     * @throws ApiError
     */
    public static releaseLookImage({
        characterId,
        imageId,
    }: {
        characterId: string,
        imageId: string,
    }): CancelablePromise<ApiResponse_bool_> {
        return __request(OpenAPI, {
            method: 'DELETE',
            url: '/api/v1/studio/entities/character/{character_id}/looks/borrowed/{image_id}',
            path: {
                'character_id': characterId,
                'image_id': imageId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Prepare
     * 保存待生成的套名，空套不进入选图列表。
     * @returns ApiResponse_CharacterLookRead_ Successful Response
     * @throws ApiError
     */
    public static prepareCharacterLook({
        characterId,
        requestBody,
    }: {
        characterId: string,
        requestBody: PrepareLook,
    }): CancelablePromise<ApiResponse_CharacterLookRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/entities/character/{character_id}/looks/prepare',
            path: {
                'character_id': characterId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Generate
     * 按当前角色、套别及角度发起生成。
     * @returns ApiResponse_TaskCreatedRead_ Successful Response
     * @throws ApiError
     */
    public static generateCharacterLook({
        characterId,
        lookId,
        requestBody,
    }: {
        characterId: string,
        lookId: string,
        requestBody: GenerateLook,
    }): CancelablePromise<ApiResponse_TaskCreatedRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/entities/character/{character_id}/looks/{look_id}/tasks',
            path: {
                'character_id': characterId,
                'look_id': lookId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Upload Image
     * 上传一张待确认的造型图，返回与用户和角色绑定的回执。
     * @returns ApiResponse_UUID_ Successful Response
     * @throws ApiError
     */
    public static stageCharacterLookUpload({
        characterId,
        formData,
    }: {
        characterId: string,
        formData: Body_stage_character_look_upload,
    }): CancelablePromise<ApiResponse_UUID_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/entities/character/{character_id}/looks/uploads',
            path: {
                'character_id': characterId,
            },
            formData: formData,
            mediaType: 'multipart/form-data',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Confirm Images
     * 按用户确认的列表顺序发布已上传的造型图。
     * @returns ApiResponse_CharacterLookRead_ Successful Response
     * @throws ApiError
     */
    public static confirmCharacterLookUploads({
        characterId,
        requestBody,
    }: {
        characterId: string,
        requestBody: ConfirmLookUploads,
    }): CancelablePromise<ApiResponse_CharacterLookRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/entities/character/{character_id}/looks/confirm-uploads',
            path: {
                'character_id': characterId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Append Images
     * 向明确选定的已有套别补图，保留原有选择。
     * @returns ApiResponse_CharacterLookRead_ Successful Response
     * @throws ApiError
     */
    public static appendCharacterLookUploads({
        characterId,
        lookId,
        requestBody,
    }: {
        characterId: string,
        lookId: string,
        requestBody: LookUploadBatch,
    }): CancelablePromise<ApiResponse_CharacterLookRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/entities/character/{character_id}/looks/{look_id}/uploads',
            path: {
                'character_id': characterId,
                'look_id': lookId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Edit Look
     * 局部更新当前角色指定套别的名称、造型说明或参考图片。
     * @returns ApiResponse_CharacterLookRead_ Successful Response
     * @throws ApiError
     */
    public static updateCharacterLook({
        characterId,
        lookId,
        requestBody,
    }: {
        characterId: string,
        lookId: string,
        requestBody: CharacterLookPatch,
    }): CancelablePromise<ApiResponse_CharacterLookRead_> {
        return __request(OpenAPI, {
            method: 'PATCH',
            url: '/api/v1/studio/entities/character/{character_id}/looks/{look_id}',
            path: {
                'character_id': characterId,
                'look_id': lookId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Choose Image
     * 设置套内主图或该成员实际视角的默认图。
     * @returns ApiResponse_CharacterLookRead_ Successful Response
     * @throws ApiError
     */
    public static selectCharacterLookImage({
        characterId,
        lookId,
        imageId,
        choice,
        requestBody,
    }: {
        characterId: string,
        lookId: string,
        imageId: string,
        choice: 'primary' | 'view-default',
        requestBody: LookImageSelection,
    }): CancelablePromise<ApiResponse_CharacterLookRead_> {
        return __request(OpenAPI, {
            method: 'PUT',
            url: '/api/v1/studio/entities/character/{character_id}/looks/{look_id}/images/{image_id}/selection/{choice}',
            path: {
                'character_id': characterId,
                'look_id': lookId,
                'image_id': imageId,
                'choice': choice,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Correct Angle
     * 校正套内成员视角，仅补选受影响的视角默认图。
     * @returns ApiResponse_CharacterLookRead_ Successful Response
     * @throws ApiError
     */
    public static correctCharacterLookAngle({
        characterId,
        lookId,
        imageId,
        requestBody,
    }: {
        characterId: string,
        lookId: string,
        imageId: string,
        requestBody: LookAngleCorrection,
    }): CancelablePromise<ApiResponse_CharacterLookRead_> {
        return __request(OpenAPI, {
            method: 'PUT',
            url: '/api/v1/studio/entities/character/{character_id}/looks/{look_id}/images/{image_id}/angle',
            path: {
                'character_id': characterId,
                'look_id': lookId,
                'image_id': imageId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Record Actor
     * 为指定定妆照成员补记实际使用的项目演员。
     * @returns ApiResponse_LookImageRead_ Successful Response
     * @throws ApiError
     */
    public static recordCharacterLookActor({
        characterId,
        lookId,
        imageId,
        requestBody,
    }: {
        characterId: string,
        lookId: string,
        imageId: string,
        requestBody: LookActorChoice,
    }): CancelablePromise<ApiResponse_LookImageRead_> {
        return __request(OpenAPI, {
            method: 'PUT',
            url: '/api/v1/studio/entities/character/{character_id}/looks/{look_id}/images/{image_id}/actor',
            path: {
                'character_id': characterId,
                'look_id': lookId,
                'image_id': imageId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Remove Image
     * 移除一个定妆照成员，保留原件，返回当前可用套别。
     * @returns ApiResponse_list_CharacterLookRead__ Successful Response
     * @throws ApiError
     */
    public static removeCharacterLookImage({
        characterId,
        lookId,
        imageId,
        requestBody,
    }: {
        characterId: string,
        lookId: string,
        imageId: string,
        requestBody?: (LookRemoval | null),
    }): CancelablePromise<ApiResponse_list_CharacterLookRead__> {
        return __request(OpenAPI, {
            method: 'DELETE',
            url: '/api/v1/studio/entities/character/{character_id}/looks/{look_id}/images/{image_id}',
            path: {
                'character_id': characterId,
                'look_id': lookId,
                'image_id': imageId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Derive
     * 将本角色造型中勾选的内容保存为独立套别。
     * @returns ApiResponse_CharacterLookRead_ Successful Response
     * @throws ApiError
     */
    public static deriveCharacterLook({
        characterId,
        lookId,
        requestBody,
    }: {
        characterId: string,
        lookId: string,
        requestBody: DeriveLook,
    }): CancelablePromise<ApiResponse_CharacterLookRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/entities/character/{character_id}/looks/{look_id}/derive',
            path: {
                'character_id': characterId,
                'look_id': lookId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Read Casting Differences
     * 按定妆图片列出当前选角差异与保留状态。
     * @returns ApiResponse_list_CastingDifference__ Successful Response
     * @throws ApiError
     */
    public static listCastingDifferences({
        characterId,
    }: {
        characterId: string,
    }): CancelablePromise<ApiResponse_list_CastingDifference__> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/entities/character/{character_id}/looks/casting-differences',
            path: {
                'character_id': characterId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Retain Image
     * 保留与当前选角不同的定妆照，不改变实际演员或原图。
     * @returns ApiResponse_CastingDifference_ Successful Response
     * @throws ApiError
     */
    public static retainCharacterLookImage({
        characterId,
        lookId,
        imageId,
        requestBody,
    }: {
        characterId: string,
        lookId: string,
        imageId: string,
        requestBody: LookActorChoice,
    }): CancelablePromise<ApiResponse_CastingDifference_> {
        return __request(OpenAPI, {
            method: 'PUT',
            url: '/api/v1/studio/entities/character/{character_id}/looks/{look_id}/images/{image_id}/retain',
            path: {
                'character_id': characterId,
                'look_id': lookId,
                'image_id': imageId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Remove Set
     * 核对确认时的范围，移除整套并保留原件。
     * @returns ApiResponse_bool_ Successful Response
     * @throws ApiError
     */
    public static removeCharacterLook({
        characterId,
        lookId,
        requestBody,
    }: {
        characterId: string,
        lookId: string,
        requestBody: LookRemoval,
    }): CancelablePromise<ApiResponse_bool_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/entities/character/{character_id}/looks/{look_id}/remove',
            path: {
                'character_id': characterId,
                'look_id': lookId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Recover Look Delivery
     * 核对原角色、套别与归档原件，仅补交同一张图。
     * @returns ApiResponse_TaskOutputRead_ Successful Response
     * @throws ApiError
     */
    public static recoverLookDelivery({
        characterId,
        lookId,
        taskId,
        fileId,
    }: {
        characterId: string,
        lookId: string,
        taskId: string,
        fileId: string,
    }): CancelablePromise<ApiResponse_TaskOutputRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/entities/character/{character_id}/looks/{look_id}/tasks/{task_id}/delivery',
            path: {
                'character_id': characterId,
                'look_id': lookId,
                'task_id': taskId,
            },
            query: {
                'file_id': fileId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Adopt Output
     * 将原图另行采用到该角色其他套别，不改原任务交付记录。
     * @returns ApiResponse_bool_ Successful Response
     * @throws ApiError
     */
    public static adoptLookOutput({
        characterId,
        lookId,
        taskId,
        requestBody,
    }: {
        characterId: string,
        lookId: string,
        taskId: string,
        requestBody: AdoptLookOutput,
    }): CancelablePromise<ApiResponse_bool_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/entities/character/{character_id}/looks/{look_id}/tasks/{task_id}/adopt',
            path: {
                'character_id': characterId,
                'look_id': lookId,
                'task_id': taskId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * To Profile
     * 仅采用所选成员作为项目演员档案照，保留原套和选角。
     * @returns ApiResponse_ActorImageRead_ Successful Response
     * @throws ApiError
     */
    public static adoptLookProfile({
        characterId,
        lookId,
        requestBody,
    }: {
        characterId: string,
        lookId: string,
        requestBody: LookProfile,
    }): CancelablePromise<ApiResponse_ActorImageRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/entities/character/{character_id}/looks/{look_id}/profile',
            path: {
                'character_id': characterId,
                'look_id': lookId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Preview Regeneration
     * 核对新任务的目标、参数与实际参考，不发起生成。
     * @returns ApiResponse_LookRegenerationPreview_ Successful Response
     * @throws ApiError
     */
    public static previewLookRegeneration({
        characterId,
        lookId,
        taskId,
        mode,
    }: {
        characterId: string,
        lookId: string,
        taskId: string,
        mode: 'original' | 'latest' | 'retry',
    }): CancelablePromise<ApiResponse_LookRegenerationPreview_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/entities/character/{character_id}/looks/{look_id}/tasks/{task_id}/regeneration/preview',
            path: {
                'character_id': characterId,
                'look_id': lookId,
                'task_id': taskId,
            },
            query: {
                'mode': mode,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Confirm Regeneration
     * 重新核权并校验预览，独立提交一个视角。
     * @returns ApiResponse_TaskCreatedRead_ Successful Response
     * @throws ApiError
     */
    public static submitLookRegeneration({
        characterId,
        lookId,
        taskId,
        mode,
        requestBody,
    }: {
        characterId: string,
        lookId: string,
        taskId: string,
        mode: 'original' | 'latest' | 'retry',
        requestBody: ConfirmLookRegeneration,
    }): CancelablePromise<ApiResponse_TaskCreatedRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/entities/character/{character_id}/looks/{look_id}/tasks/{task_id}/regeneration',
            path: {
                'character_id': characterId,
                'look_id': lookId,
                'task_id': taskId,
            },
            query: {
                'mode': mode,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
}

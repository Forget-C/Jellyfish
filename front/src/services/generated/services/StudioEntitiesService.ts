/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ActorCreate } from '../models/ActorCreate';
import type { ActorDerive } from '../models/ActorDerive';
import type { ActorLibraryUpdate } from '../models/ActorLibraryUpdate';
import type { ActorUpdate } from '../models/ActorUpdate';
import type { AdoptReferenceMainRequest } from '../models/AdoptReferenceMainRequest';
import type { ApiResponse_ActorLibraryReceipt_ } from '../models/ApiResponse_ActorLibraryReceipt_';
import type { ApiResponse_ActorPhotoRemoval_ } from '../models/ApiResponse_ActorPhotoRemoval_';
import type { ApiResponse_CastRemoval_ } from '../models/ApiResponse_CastRemoval_';
import type { ApiResponse_CharacterImageRead_ } from '../models/ApiResponse_CharacterImageRead_';
import type { ApiResponse_dict_str__Any__ } from '../models/ApiResponse_dict_str__Any__';
import type { ApiResponse_EntityNameExistenceCheckResponse_ } from '../models/ApiResponse_EntityNameExistenceCheckResponse_';
import type { ApiResponse_list_ActorImageRead__ } from '../models/ApiResponse_list_ActorImageRead__';
import type { ApiResponse_NoneType_ } from '../models/ApiResponse_NoneType_';
import type { ApiResponse_PaginatedData_dict_str__Any___ } from '../models/ApiResponse_PaginatedData_dict_str__Any___';
import type { ApiResponse_TaskCreatedRead_ } from '../models/ApiResponse_TaskCreatedRead_';
import type { ApiResponse_Union_str__NoneType__ } from '../models/ApiResponse_Union_str__NoneType__';
import type { AssetAnalysisRequest } from '../models/AssetAnalysisRequest';
import type { CandidateAdoption } from '../models/CandidateAdoption';
import type { CharacterCreate } from '../models/CharacterCreate';
import type { CharacterUpdate } from '../models/CharacterUpdate';
import type { CostumeCreate } from '../models/CostumeCreate';
import type { CostumeUpdate } from '../models/CostumeUpdate';
import type { DefaultActorRequest } from '../models/DefaultActorRequest';
import type { EntityNameExistenceCheckRequest } from '../models/EntityNameExistenceCheckRequest';
import type { ImageSourceRequest } from '../models/ImageSourceRequest';
import type { LibraryCopyRequest } from '../models/LibraryCopyRequest';
import type { ProfileImageChoice } from '../models/ProfileImageChoice';
import type { PropCreate } from '../models/PropCreate';
import type { PropUpdate } from '../models/PropUpdate';
import type { SceneCreate } from '../models/SceneCreate';
import type { SceneUpdate } from '../models/SceneUpdate';
import type { CancelablePromise } from '../core/CancelablePromise';
import { OpenAPI } from '../core/OpenAPI';
import { request as __request } from '../core/request';
export class StudioEntitiesService {
    /**
     * Derive Actor
     * 在原演员所属范围新建演员，仅记录直接衍生出处。
     * @returns ApiResponse_dict_str__Any__ Successful Response
     * @throws ApiError
     */
    public static deriveActor({
        entityId,
        requestBody,
    }: {
        entityId: string,
        requestBody: ActorDerive,
    }): CancelablePromise<ApiResponse_dict_str__Any__> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/entities/actor/{entity_id}/derive',
            path: {
                'entity_id': entityId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Check Person Draft Access
     * 核实人物草稿目标范围的读写资格，返回项目实例标识。已有档案仍需单独重读。
     * @returns ApiResponse_Union_str__NoneType__ Successful Response
     * @throws ApiError
     */
    public static checkPersonDraftAccess({
        action,
        projectId,
    }: {
        action: 'create' | 'update',
        projectId?: (string | null),
    }): CancelablePromise<ApiResponse_Union_str__NoneType__> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/entities/drafts/access',
            query: {
                'action': action,
                'project_id': projectId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Add Profile Image
     * 旧补选入口已停写。请维护演员档案照、保存长期参考或管理定妆照。
     * @returns ApiResponse_CharacterImageRead_ Successful Response
     * @throws ApiError
     */
    public static chooseCharacterProfileImage({
        entityId,
        requestBody,
    }: {
        entityId: string,
        requestBody: ProfileImageChoice,
    }): CancelablePromise<ApiResponse_CharacterImageRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/entities/character/{entity_id}/profile-images',
            path: {
                'entity_id': entityId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                409: `角色档案照已停写`,
                422: `Validation Error`,
            },
        });
    }
    /**
     * Set Character Default Actor
     * 指定或解除本项目演员，不修改角色设定、照片或来源。携带 request_id 重试只确认原操作，当前人选以角色详情为准。
     * @returns ApiResponse_NoneType_ Successful Response
     * @throws ApiError
     */
    public static setCharacterDefaultActor({
        entityId,
        requestBody,
    }: {
        entityId: string,
        requestBody: DefaultActorRequest,
    }): CancelablePromise<ApiResponse_NoneType_> {
        return __request(OpenAPI, {
            method: 'PUT',
            url: '/api/v1/studio/entities/character/{entity_id}/default-actor',
            path: {
                'entity_id': entityId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Create Asset Analysis Task
     * 分析编辑器中的资产描述并返回任务回执。
     * @returns ApiResponse_TaskCreatedRead_ Successful Response
     * @throws ApiError
     */
    public static createAssetAnalysisTask({
        entityType,
        entityId,
        requestBody,
    }: {
        entityType: 'actor' | 'scene' | 'prop' | 'costume',
        entityId: string,
        requestBody: AssetAnalysisRequest,
    }): CancelablePromise<ApiResponse_TaskCreatedRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/entities/{entity_type}/{entity_id}/analysis/tasks',
            path: {
                'entity_type': entityType,
                'entity_id': entityId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * 从上传图片或资产库创建独立图片来源对象
     * @returns ApiResponse_dict_str__Any__ Successful Response
     * @throws ApiError
     */
    public static createImageSourceEntityApiV1StudioEntitiesEntityTypeImageSourcePost({
        entityType,
        requestBody,
    }: {
        entityType: string,
        requestBody: ImageSourceRequest,
    }): CancelablePromise<ApiResponse_dict_str__Any__> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/entities/{entity_type}/image-source',
            path: {
                'entity_type': entityType,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                409: `角色档案照已停写或请求与已有记录冲突`,
                422: `Validation Error`,
            },
        });
    }
    /**
     * Adopt Candidate Photos
     * 将同范围候选、旧角色或其他演员的归档结果整组补入指定演员，仅补空缺选择。同一请求重放只读原成员。
     * @returns ApiResponse_list_ActorImageRead__ Successful Response
     * @throws ApiError
     */
    public static adoptCandidatePhotos({
        entityId,
        requestBody,
    }: {
        entityId: string,
        requestBody: CandidateAdoption,
    }): CancelablePromise<ApiResponse_list_ActorImageRead__> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/entities/actor/{entity_id}/candidate-photos',
            path: {
                'entity_id': entityId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * 采用参考图的独立副本作为对象主图
     * @returns ApiResponse_dict_str__Any__ Successful Response
     * @throws ApiError
     */
    public static adoptEntityReferenceMainApiV1StudioEntitiesEntityTypeEntityIdAdoptReferenceMainPost({
        entityType,
        entityId,
        requestBody,
    }: {
        entityType: string,
        entityId: string,
        requestBody: AdoptReferenceMainRequest,
    }): CancelablePromise<ApiResponse_dict_str__Any__> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/entities/{entity_type}/{entity_id}/adopt-reference-main',
            path: {
                'entity_type': entityType,
                'entity_id': entityId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                409: `角色档案照已停写或请求与已有记录冲突`,
                422: `Validation Error`,
            },
        });
    }
    /**
     * 将项目对象独立复制到资产库
     * @returns ApiResponse_dict_str__Any__ Successful Response
     * @throws ApiError
     */
    public static publishEntityToLibraryApiV1StudioEntitiesEntityTypeEntityIdPublishToLibraryPost({
        entityType,
        entityId,
        requestBody,
    }: {
        entityType: string,
        entityId: string,
        requestBody: LibraryCopyRequest,
    }): CancelablePromise<ApiResponse_dict_str__Any__> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/entities/{entity_type}/{entity_id}/publish-to-library',
            path: {
                'entity_type': entityType,
                'entity_id': entityId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                409: `制作角色直接入库已停用或副本核对冲突`,
                422: `Validation Error`,
            },
        });
    }
    /**
     * 批量检测资产名称是否存在（模糊匹配，不分页）
     * @returns ApiResponse_EntityNameExistenceCheckResponse_ Successful Response
     * @throws ApiError
     */
    public static checkEntityNamesExistenceApiV1StudioEntitiesExistenceCheckPost({
        requestBody,
    }: {
        requestBody: EntityNameExistenceCheckRequest,
    }): CancelablePromise<ApiResponse_EntityNameExistenceCheckResponse_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/entities/existence-check',
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * 统一实体列表（分页）
     * @returns ApiResponse_PaginatedData_dict_str__Any___ Successful Response
     * @throws ApiError
     */
    public static listEntitiesApiV1StudioEntitiesEntityTypeGet({
        entityType,
        projectId,
        q,
        exactName,
        importedActorId,
        source,
        hasCover,
        style,
        visualStyle,
        order,
        isDesc = false,
        page = 1,
        pageSize = 10,
    }: {
        entityType: string,
        /**
         * 所属项目；不传时仅查询共享资产
         */
        projectId?: (string | null),
        /**
         * 关键字，过滤 name/description
         */
        q?: (string | null),
        /**
         * 按数据库名称规则匹配同名对象
         */
        exactName?: (string | null),
        /**
         * 仅查询项目从指定库演员直接导入的副本
         */
        importedActorId?: (string | null),
        /**
         * 卡片来源，多个值取并集
         */
        source?: (Array<'created' | 'library' | 'upload' | 'project' | 'role_conversion'> | null),
        /**
         * 是否有可解析的已保存封面引用
         */
        hasCover?: (boolean | null),
        /**
         * 题材/风格（单值）
         */
        style?: (string | null),
        /**
         * 画面表现形式（单值：真人/动漫）
         */
        visualStyle?: (string | null),
        order?: (string | null),
        isDesc?: boolean,
        page?: number,
        pageSize?: number,
    }): CancelablePromise<ApiResponse_PaginatedData_dict_str__Any___> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/entities/{entity_type}',
            path: {
                'entity_type': entityType,
            },
            query: {
                'project_id': projectId,
                'q': q,
                'exact_name': exactName,
                'imported_actor_id': importedActorId,
                'source': source,
                'has_cover': hasCover,
                'style': style,
                'visual_style': visualStyle,
                'order': order,
                'is_desc': isDesc,
                'page': page,
                'page_size': pageSize,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * 统一创建实体
     * 解析分类请求，交由业务服务验证路径类别并处理实体。
     * @returns ApiResponse_dict_str__Any__ Successful Response
     * @throws ApiError
     */
    public static createEntityApiV1StudioEntitiesEntityTypePost({
        entityType,
        requestBody,
    }: {
        entityType: string,
        requestBody: (ActorCreate | CharacterCreate | SceneCreate | PropCreate | CostumeCreate),
    }): CancelablePromise<ApiResponse_dict_str__Any__> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/entities/{entity_type}',
            path: {
                'entity_type': entityType,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                409: `角色档案照已停写或请求与已有记录冲突`,
                422: `Validation Error`,
            },
        });
    }
    /**
     * 统一获取实体
     * @returns ApiResponse_dict_str__Any__ Successful Response
     * @throws ApiError
     */
    public static getEntityApiV1StudioEntitiesEntityTypeEntityIdGet({
        entityType,
        entityId,
    }: {
        entityType: string,
        entityId: string,
    }): CancelablePromise<ApiResponse_dict_str__Any__> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/entities/{entity_type}/{entity_id}',
            path: {
                'entity_type': entityType,
                'entity_id': entityId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * 统一更新实体
     * 解析分类请求，交由业务服务验证路径类别并处理实体。
     * @returns ApiResponse_dict_str__Any__ Successful Response
     * @throws ApiError
     */
    public static updateEntityApiV1StudioEntitiesEntityTypeEntityIdPatch({
        entityType,
        entityId,
        requestBody,
    }: {
        entityType: string,
        entityId: string,
        requestBody: (ActorUpdate | CharacterUpdate | SceneUpdate | PropUpdate | CostumeUpdate),
    }): CancelablePromise<ApiResponse_dict_str__Any__> {
        return __request(OpenAPI, {
            method: 'PATCH',
            url: '/api/v1/studio/entities/{entity_type}/{entity_id}',
            path: {
                'entity_type': entityType,
                'entity_id': entityId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * 统一删除实体
     * @returns ApiResponse_NoneType_ Successful Response
     * @throws ApiError
     */
    public static deleteEntityApiV1StudioEntitiesEntityTypeEntityIdDelete({
        entityType,
        entityId,
        review,
    }: {
        entityType: string,
        entityId: string,
        review?: (string | null),
    }): CancelablePromise<ApiResponse_NoneType_> {
        return __request(OpenAPI, {
            method: 'DELETE',
            url: '/api/v1/studio/entities/{entity_type}/{entity_id}',
            path: {
                'entity_type': entityType,
                'entity_id': entityId,
            },
            query: {
                'review': review,
            },
            errors: {
                409: `来源仍被长期参考使用，请先更换或解除参考`,
                422: `Validation Error`,
            },
        });
    }
    /**
     * Inspect Cast Removal
     * 确认前核对演员或角色的删除范围。
     * @returns ApiResponse_CastRemoval_ Successful Response
     * @throws ApiError
     */
    public static inspectCastRemoval({
        entityType,
        entityId,
    }: {
        entityType: 'actor' | 'character',
        entityId: string,
    }): CancelablePromise<ApiResponse_CastRemoval_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/entities/{entity_type}/{entity_id}/removal',
            path: {
                'entity_type': entityType,
                'entity_id': entityId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * 统一实体图片列表（分页）
     * @returns ApiResponse_PaginatedData_dict_str__Any___ Successful Response
     * @throws ApiError
     */
    public static listEntityImagesApiV1StudioEntitiesEntityTypeEntityIdImagesGet({
        entityType,
        entityId,
        order,
        isDesc = false,
        page = 1,
        pageSize = 10,
    }: {
        entityType: string,
        entityId: string,
        order?: (string | null),
        isDesc?: boolean,
        page?: number,
        pageSize?: number,
    }): CancelablePromise<ApiResponse_PaginatedData_dict_str__Any___> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/entities/{entity_type}/{entity_id}/images',
            path: {
                'entity_type': entityType,
                'entity_id': entityId,
            },
            query: {
                'order': order,
                'is_desc': isDesc,
                'page': page,
                'page_size': pageSize,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * 统一创建实体图片
     * 追加演员档案照仅补空缺主图和视角默认图，传入选择标记不覆盖已有选择。演员可传 request_id（UUID），原样重试只读原成员。
     * @returns ApiResponse_dict_str__Any__ Successful Response
     * @throws ApiError
     */
    public static createEntityImageApiV1StudioEntitiesEntityTypeEntityIdImagesPost({
        entityType,
        entityId,
        requestBody,
    }: {
        entityType: string,
        entityId: string,
        requestBody: Record<string, any>,
    }): CancelablePromise<ApiResponse_dict_str__Any__> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/entities/{entity_type}/{entity_id}/images',
            path: {
                'entity_type': entityType,
                'entity_id': entityId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                409: `角色档案照已停写、提交内容已改变或原成员已移除`,
                422: `Validation Error`,
            },
        });
    }
    /**
     * 统一更新实体图片
     * 演员档案照设置 is_primary 或 is_view_default 须单独提交，附 expected_choice 对象，含目标原 file_id、view_angle 和对应原选择 primary 或 view_default 的成员 ID，缺选择用 null。仅演员档案照可单独校正 view_angle 为 FRONT、LEFT、TOP 或 BACK。同时提交 expected 对象，含原 file_id、原 view_angle、原视角默认成员 ID source_default 和目标视角默认成员 ID target_default，缺默认用 null。原件或选择变化返回 409。
     * @returns ApiResponse_dict_str__Any__ Successful Response
     * @throws ApiError
     */
    public static updateEntityImageApiV1StudioEntitiesEntityTypeEntityIdImagesImageIdPatch({
        entityType,
        entityId,
        imageId,
        requestBody,
    }: {
        entityType: string,
        entityId: string,
        imageId: number,
        requestBody: Record<string, any>,
    }): CancelablePromise<ApiResponse_dict_str__Any__> {
        return __request(OpenAPI, {
            method: 'PATCH',
            url: '/api/v1/studio/entities/{entity_type}/{entity_id}/images/{image_id}',
            path: {
                'entity_type': entityType,
                'entity_id': entityId,
                'image_id': imageId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                409: `角色档案照已停写或来源仍被长期参考使用，请先更换或解除参考`,
                422: `Validation Error`,
            },
        });
    }
    /**
     * 统一删除实体图片
     * @returns ApiResponse_NoneType_ Successful Response
     * @throws ApiError
     */
    public static deleteEntityImageApiV1StudioEntitiesEntityTypeEntityIdImagesImageIdDelete({
        entityType,
        entityId,
        imageId,
        review,
    }: {
        entityType: string,
        entityId: string,
        imageId: number,
        /**
         * 演员档案照必填移除核对值
         */
        review?: (string | null),
    }): CancelablePromise<ApiResponse_NoneType_> {
        return __request(OpenAPI, {
            method: 'DELETE',
            url: '/api/v1/studio/entities/{entity_type}/{entity_id}/images/{image_id}',
            path: {
                'entity_type': entityType,
                'entity_id': entityId,
                'image_id': imageId,
            },
            query: {
                'review': review,
            },
            errors: {
                409: `角色档案照已停写、存在依赖或档案照移除范围未经核对`,
                422: `Validation Error`,
            },
        });
    }
    /**
     * Inspect Actor Photo Removal
     * 预览移除档案照的范围，提交时须携带本次核对结果。
     * @returns ApiResponse_ActorPhotoRemoval_ Successful Response
     * @throws ApiError
     */
    public static inspectActorPhotoRemoval({
        entityId,
        imageId,
    }: {
        entityId: string,
        imageId: number,
    }): CancelablePromise<ApiResponse_ActorPhotoRemoval_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/entities/actor/{entity_id}/images/{image_id}/removal',
            path: {
                'entity_id': entityId,
                'image_id': imageId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Update Actor Library Copy
     * 按双方核对过的演员字段及所选追加照片更新直接入库或导入关系中的另一端，返回提交及目标标识。
     * @returns ApiResponse_ActorLibraryReceipt_ Successful Response
     * @throws ApiError
     */
    public static updateActorLibraryCopy({
        entityId,
        requestBody,
    }: {
        entityId: string,
        requestBody: ActorLibraryUpdate,
    }): CancelablePromise<ApiResponse_ActorLibraryReceipt_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/entities/actor/{entity_id}/update-library-copy',
            path: {
                'entity_id': entityId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
}

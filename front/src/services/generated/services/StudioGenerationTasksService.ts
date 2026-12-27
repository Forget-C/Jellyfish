/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ApiResponse_CandidateBatchRead_ } from '../models/ApiResponse_CandidateBatchRead_';
import type { ApiResponse_list_CandidateRound__ } from '../models/ApiResponse_list_CandidateRound__';
import type { ApiResponse_TaskCreatedRead_ } from '../models/ApiResponse_TaskCreatedRead_';
import type { ApiResponse_TaskOutputRead_ } from '../models/ApiResponse_TaskOutputRead_';
import type { AppearanceAssistanceRequest } from '../models/AppearanceAssistanceRequest';
import type { AppearanceCandidateRequest } from '../models/AppearanceCandidateRequest';
import type { GenerationSubmitRequest } from '../models/GenerationSubmitRequest';
import type { ProjectAppearanceCandidateRequest } from '../models/ProjectAppearanceCandidateRequest';
import type { CancelablePromise } from '../core/CancelablePromise';
import { OpenAPI } from '../core/OpenAPI';
import { request as __request } from '../core/request';
export class StudioGenerationTasksService {
    /**
     * 查回旧演员档案照任务
     * 停写后仅允许原发起人凭相同提交标识及参数查回已有任务。新提交请使用外貌候选或指定演员补图。
     * @returns ApiResponse_TaskCreatedRead_ Successful Response
     * @throws ApiError
     */
    public static submitActorImageGenerationTaskApiV1StudioGenerationTasksActorsActorIdSlotsSlotIdTasksPost({
        actorId,
        slotId,
        requestBody,
        idempotencyKey,
    }: {
        actorId: string,
        slotId: number,
        requestBody: GenerationSubmitRequest,
        idempotencyKey?: (string | null),
    }): CancelablePromise<ApiResponse_TaskCreatedRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/generation-tasks/actors/{actor_id}/slots/{slot_id}/tasks',
            path: {
                'actor_id': actorId,
                'slot_id': slotId,
            },
            headers: {
                'Idempotency-Key': idempotencyKey,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * 查回旧角色档案照任务
     * 停写后仅允许原发起人凭相同提交标识及参数查回已有任务。有效槽位的新请求返回 409。
     * @returns ApiResponse_TaskCreatedRead_ Successful Response
     * @throws ApiError
     */
    public static submitCharacterImageGenerationTaskApiV1StudioGenerationTasksCharactersCharacterIdSlotsSlotIdTasksPost({
        characterId,
        slotId,
        requestBody,
        idempotencyKey,
    }: {
        characterId: string,
        slotId: number,
        requestBody: GenerationSubmitRequest,
        idempotencyKey?: (string | null),
    }): CancelablePromise<ApiResponse_TaskCreatedRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/generation-tasks/characters/{character_id}/slots/{slot_id}/tasks',
            path: {
                'character_id': characterId,
                'slot_id': slotId,
            },
            headers: {
                'Idempotency-Key': idempotencyKey,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * 提交资产图片任务
     * 绑定道具、场景或服装图片槽位；资产类型仅用于受限路径匹配。
     * @returns ApiResponse_TaskCreatedRead_ Successful Response
     * @throws ApiError
     */
    public static submitAssetImageGenerationTaskApiV1StudioGenerationTasksAssetsAssetTypeAssetIdSlotsSlotIdTasksPost({
        assetType,
        assetId,
        slotId,
        requestBody,
        idempotencyKey,
    }: {
        assetType: 'prop' | 'scene' | 'costume',
        assetId: string,
        slotId: number,
        requestBody: GenerationSubmitRequest,
        idempotencyKey?: (string | null),
    }): CancelablePromise<ApiResponse_TaskCreatedRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/generation-tasks/assets/{asset_type}/{asset_id}/slots/{slot_id}/tasks',
            path: {
                'asset_type': assetType,
                'asset_id': assetId,
                'slot_id': slotId,
            },
            headers: {
                'Idempotency-Key': idempotencyKey,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Recover Portrait Delivery
     * 仅向原演员补交已归档的单张图片。旧演员沿用原槽位和版本，角色档案照不补交。
     * @returns ApiResponse_TaskOutputRead_ Successful Response
     * @throws ApiError
     */
    public static recoverPortraitDelivery({
        taskId,
    }: {
        taskId: string,
    }): CancelablePromise<ApiResponse_TaskOutputRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/generation-tasks/appearance-tasks/{task_id}/delivery',
            path: {
                'task_id': taskId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Recover Appearance Archive
     * 仅取回已生成的外貌、定妆照或旧人像原图。旧角色只归档。重复提交查回同一归档操作，不创建新的提供方任务。
     * @returns ApiResponse_TaskCreatedRead_ Successful Response
     * @throws ApiError
     */
    public static recoverAppearanceArchive({
        taskId,
    }: {
        taskId: string,
    }): CancelablePromise<ApiResponse_TaskCreatedRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/generation-tasks/appearance-tasks/{task_id}/archive',
            path: {
                'task_id': taskId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Retry Appearance Task
     * 仅重试原任务对应的单张失败图片，重复调用查回同一后继任务。
     * @returns ApiResponse_TaskCreatedRead_ Successful Response
     * @throws ApiError
     */
    public static retryAppearanceTask({
        taskId,
    }: {
        taskId: string,
    }): CancelablePromise<ApiResponse_TaskCreatedRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/generation-tasks/appearance-tasks/{task_id}/retry',
            path: {
                'task_id': taskId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Submit Actor Portrait
     * 明确给当前项目或库的指定演员追加档案照。每个视角归档后独立交付，不预建位置。
     * @returns ApiResponse_CandidateBatchRead_ Successful Response
     * @throws ApiError
     */
    public static submitActorPortrait({
        actorId,
        requestBody,
        projectId,
        idempotencyKey,
    }: {
        actorId: string,
        requestBody: AppearanceCandidateRequest,
        projectId?: (string | null),
        idempotencyKey?: (string | null),
    }): CancelablePromise<ApiResponse_CandidateBatchRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/generation-tasks/actor-portraits/{actor_id}',
            path: {
                'actor_id': actorId,
            },
            headers: {
                'Idempotency-Key': idempotencyKey,
            },
            query: {
                'project_id': projectId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * List Candidate Rounds
     * 按发起次序从新到旧找回本人可读的候选批次。省略项目时仅查库。
     * @returns ApiResponse_list_CandidateRound__ Successful Response
     * @throws ApiError
     */
    public static listCandidateRounds({
        creationId,
        projectId,
    }: {
        creationId: string,
        projectId?: (string | null),
    }): CancelablePromise<ApiResponse_list_CandidateRound__> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/generation-tasks/appearance-candidates/{creation_id}/rounds',
            path: {
                'creation_id': creationId,
            },
            query: {
                'project_id': projectId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Create Project Candidate
     * 在项目范围生成待挑选的图片，不预建演员或图片成员。
     * @returns ApiResponse_CandidateBatchRead_ Successful Response
     * @throws ApiError
     */
    public static submitAppearanceCandidate({
        projectId,
        requestBody,
        idempotencyKey,
    }: {
        projectId: string,
        requestBody: ProjectAppearanceCandidateRequest,
        idempotencyKey?: (string | null),
    }): CancelablePromise<ApiResponse_CandidateBatchRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/generation-tasks/projects/{project_id}/appearance-candidates',
            path: {
                'project_id': projectId,
            },
            headers: {
                'Idempotency-Key': idempotencyKey,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Create Library Candidate
     * 在当前租户资产库生成私有候选，不接受客户端指定归属。
     * @returns ApiResponse_CandidateBatchRead_ Successful Response
     * @throws ApiError
     */
    public static submitLibraryAppearanceCandidate({
        requestBody,
        idempotencyKey,
    }: {
        requestBody: AppearanceCandidateRequest,
        idempotencyKey?: (string | null),
    }): CancelablePromise<ApiResponse_CandidateBatchRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/generation-tasks/library/appearance-candidates',
            headers: {
                'Idempotency-Key': idempotencyKey,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Project Assistance
     * 在当前项目内主动请求一次外貌文字建议。
     * @returns ApiResponse_TaskCreatedRead_ Successful Response
     * @throws ApiError
     */
    public static submitProjectAppearanceAssistance({
        projectId,
        requestBody,
        idempotencyKey,
    }: {
        projectId: string,
        requestBody: AppearanceAssistanceRequest,
        idempotencyKey?: (string | null),
    }): CancelablePromise<ApiResponse_TaskCreatedRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/generation-tasks/projects/{project_id}/appearance-assistance',
            path: {
                'project_id': projectId,
            },
            headers: {
                'Idempotency-Key': idempotencyKey,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Library Assistance
     * 仅在获准的资产库创建范围请求私有文字建议。
     * @returns ApiResponse_TaskCreatedRead_ Successful Response
     * @throws ApiError
     */
    public static submitLibraryAppearanceAssistance({
        requestBody,
        idempotencyKey,
    }: {
        requestBody: AppearanceAssistanceRequest,
        idempotencyKey?: (string | null),
    }): CancelablePromise<ApiResponse_TaskCreatedRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/generation-tasks/library/appearance-assistance',
            headers: {
                'Idempotency-Key': idempotencyKey,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
}

/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ApiResponse_ExperimentSessionRead_ } from '../models/ApiResponse_ExperimentSessionRead_';
import type { ApiResponse_list_ExperimentSessionRead__ } from '../models/ApiResponse_list_ExperimentSessionRead__';
import type { ApiResponse_NoneType_ } from '../models/ApiResponse_NoneType_';
import type { ExperimentSessionCreate } from '../models/ExperimentSessionCreate';
import type { ExperimentSessionUpdate } from '../models/ExperimentSessionUpdate';
import type { CancelablePromise } from '../core/CancelablePromise';
import { OpenAPI } from '../core/OpenAPI';
import { request as __request } from '../core/request';
export class StudioExperimentSessionsService {
    /**
     * Create Experiment Session
     * 创建仅用于展示历史的新实验会话。
     * @returns ApiResponse_ExperimentSessionRead_ Successful Response
     * @throws ApiError
     */
    public static createExperimentSessionApiV1StudioExperimentSessionsPost({
        requestBody,
    }: {
        requestBody: ExperimentSessionCreate,
    }): CancelablePromise<ApiResponse_ExperimentSessionRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/experiment-sessions',
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * List Experiment Sessions
     * 按实验室类型读取最近更新的会话列表。
     * @returns ApiResponse_list_ExperimentSessionRead__ Successful Response
     * @throws ApiError
     */
    public static listExperimentSessionsApiV1StudioExperimentSessionsGet({
        labType,
    }: {
        labType: 'chat' | 'text' | 'image' | 'video',
    }): CancelablePromise<ApiResponse_list_ExperimentSessionRead__> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/experiment-sessions',
            query: {
                'lab_type': labType,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Update Experiment Session
     * 更新会话标题。
     * @returns ApiResponse_ExperimentSessionRead_ Successful Response
     * @throws ApiError
     */
    public static updateExperimentSessionApiV1StudioExperimentSessionsSessionIdPatch({
        sessionId,
        requestBody,
    }: {
        sessionId: string,
        requestBody: ExperimentSessionUpdate,
    }): CancelablePromise<ApiResponse_ExperimentSessionRead_> {
        return __request(OpenAPI, {
            method: 'PATCH',
            url: '/api/v1/studio/experiment-sessions/{session_id}',
            path: {
                'session_id': sessionId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Delete Experiment Session
     * 锁定会话并检查活动任务，避免与新任务提交交错。
     *
     * P2 接入审计后，应在提交成功的同一事务中记录删除事件。
     * @returns ApiResponse_NoneType_ Successful Response
     * @throws ApiError
     */
    public static deleteExperimentSessionApiV1StudioExperimentSessionsSessionIdDelete({
        sessionId,
    }: {
        sessionId: string,
    }): CancelablePromise<ApiResponse_NoneType_> {
        return __request(OpenAPI, {
            method: 'DELETE',
            url: '/api/v1/studio/experiment-sessions/{session_id}',
            path: {
                'session_id': sessionId,
            },
            errors: {
                409: `会话仍有未结束的轮次、任务或压缩请求`,
                422: `Validation Error`,
            },
        });
    }
    /**
     * Clear Experiment Messages
     * 清空不含生成任务的会话历史，避免运行任务失去展示归属。
     *
     * 多模态聊天通过 X-Conversation-Generation 校验会话代次，试模入口沿用原行为。
     * @returns ApiResponse_NoneType_ Successful Response
     * @throws ApiError
     */
    public static clearExperimentMessagesApiV1StudioExperimentSessionsSessionIdMessagesDelete({
        sessionId,
        xConversationGeneration,
    }: {
        sessionId: string,
        xConversationGeneration?: number,
    }): CancelablePromise<ApiResponse_NoneType_> {
        return __request(OpenAPI, {
            method: 'DELETE',
            url: '/api/v1/studio/experiment-sessions/{session_id}/messages',
            path: {
                'session_id': sessionId,
            },
            headers: {
                'X-Conversation-Generation': xConversationGeneration,
            },
            errors: {
                409: `会话已变化或仍有未结束的轮次或任务`,
                422: `Validation Error`,
            },
        });
    }
}

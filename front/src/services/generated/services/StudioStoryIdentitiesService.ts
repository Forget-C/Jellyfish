/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ApiResponse_CandidateResults_ } from '../models/ApiResponse_CandidateResults_';
import type { ApiResponse_MergePreview_ } from '../models/ApiResponse_MergePreview_';
import type { ApiResponse_MergeReceipt_ } from '../models/ApiResponse_MergeReceipt_';
import type { ApiResponse_RemovalPreview_ } from '../models/ApiResponse_RemovalPreview_';
import type { ApiResponse_RemovalReceipt_ } from '../models/ApiResponse_RemovalReceipt_';
import type { ApiResponse_RolePreview_ } from '../models/ApiResponse_RolePreview_';
import type { ApiResponse_RoleReceipt_ } from '../models/ApiResponse_RoleReceipt_';
import type { ApiResponse_StoryIdentity_ } from '../models/ApiResponse_StoryIdentity_';
import type { ApiResponse_StoryList_ } from '../models/ApiResponse_StoryList_';
import type { ApiResponse_UndoEntry_ } from '../models/ApiResponse_UndoEntry_';
import type { MergeCommand } from '../models/MergeCommand';
import type { MergePair } from '../models/MergePair';
import type { RemovalCommand } from '../models/RemovalCommand';
import type { RemovalTarget } from '../models/RemovalTarget';
import type { RoleCommand } from '../models/RoleCommand';
import type { RolePlan } from '../models/RolePlan';
import type { StorySearchBatch } from '../models/StorySearchBatch';
import type { StoryWrite } from '../models/StoryWrite';
import type { CancelablePromise } from '../core/CancelablePromise';
import { OpenAPI } from '../core/OpenAPI';
import { request as __request } from '../core/request';
export class StudioStoryIdentitiesService {
    /**
     * 读取项目故事身份（最多 20 项，超出时请分页检索）
     * @returns ApiResponse_StoryList_ Successful Response
     * @throws ApiError
     */
    public static listStoryIdentities({
        projectId,
    }: {
        projectId: string,
    }): CancelablePromise<ApiResponse_StoryList_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/projects/{project_id}/story-identities',
            path: {
                'project_id': projectId,
            },
            errors: {
                409: `身份超过 20 项，请使用 searchStoryIdentities 分页检索`,
                422: `Validation Error`,
            },
        });
    }
    /**
     * 提交独立项目设定
     * @returns ApiResponse_StoryIdentity_ Successful Response
     * @throws ApiError
     */
    public static saveStoryIdentity({
        projectId,
        requestBody,
    }: {
        projectId: string,
        requestBody: StoryWrite,
    }): CancelablePromise<ApiResponse_StoryIdentity_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/projects/{project_id}/story-identities',
            path: {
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
     * 读取身份设定与依据
     * @returns ApiResponse_StoryIdentity_ Successful Response
     * @throws ApiError
     */
    public static getStoryIdentity({
        identityId,
        projectId,
    }: {
        identityId: string,
        projectId: string,
    }): CancelablePromise<ApiResponse_StoryIdentity_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/projects/{project_id}/story-identities/{identity_id}',
            path: {
                'identity_id': identityId,
                'project_id': projectId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * 回查创作者决定与原始回执
     * @returns ApiResponse_StoryIdentity_ Successful Response
     * @throws ApiError
     */
    public static getStoryDecision({
        requestId,
        projectId,
    }: {
        requestId: string,
        projectId: string,
    }): CancelablePromise<ApiResponse_StoryIdentity_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/projects/{project_id}/story-identities/decisions/{request_id}',
            path: {
                'request_id': requestId,
                'project_id': projectId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * 批量检索项目故事身份候选
     * @returns ApiResponse_CandidateResults_ Successful Response
     * @throws ApiError
     */
    public static searchStoryIdentities({
        projectId,
        requestBody,
    }: {
        projectId: string,
        requestBody: StorySearchBatch,
    }): CancelablePromise<ApiResponse_CandidateResults_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/projects/{project_id}/story-identities/search',
            path: {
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
     * 核对合并双方与受影响的关系
     * @returns ApiResponse_MergePreview_ Successful Response
     * @throws ApiError
     */
    public static previewIdentityMerge({
        projectId,
        requestBody,
    }: {
        projectId: string,
        requestBody: MergePair,
    }): CancelablePromise<ApiResponse_MergePreview_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/projects/{project_id}/story-identities/merge/preview',
            path: {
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
     * 确认合并项目身份
     * @returns ApiResponse_MergeReceipt_ Successful Response
     * @throws ApiError
     */
    public static commitIdentityMerge({
        projectId,
        requestBody,
    }: {
        projectId: string,
        requestBody: MergeCommand,
    }): CancelablePromise<ApiResponse_MergeReceipt_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/projects/{project_id}/story-identities/merge',
            path: {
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
     * 核对故事角色及关联范围
     * @returns ApiResponse_RolePreview_ Successful Response
     * @throws ApiError
     */
    public static previewRoleChange({
        projectId,
        requestBody,
    }: {
        projectId: string,
        requestBody: RolePlan,
    }): CancelablePromise<ApiResponse_RolePreview_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/projects/{project_id}/story-identities/role-change/preview',
            path: {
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
     * 确认故事角色拆并或改派
     * @returns ApiResponse_RoleReceipt_ Successful Response
     * @throws ApiError
     */
    public static commitRoleChange({
        projectId,
        requestBody,
    }: {
        projectId: string,
        requestBody: RoleCommand,
    }): CancelablePromise<ApiResponse_RoleReceipt_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/projects/{project_id}/story-identities/role-change',
            path: {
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
     * 核对身份移除影响
     * @returns ApiResponse_RemovalPreview_ Successful Response
     * @throws ApiError
     */
    public static previewIdentityRemoval({
        projectId,
        requestBody,
    }: {
        projectId: string,
        requestBody: RemovalTarget,
    }): CancelablePromise<ApiResponse_RemovalPreview_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/projects/{project_id}/story-identities/remove/preview',
            path: {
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
     * 仅解除预览中的章节关联，保留项目身份
     * @returns ApiResponse_UndoEntry_ Successful Response
     * @throws ApiError
     */
    public static unlinkIdentityChapters({
        projectId,
        requestBody,
    }: {
        projectId: string,
        requestBody: RemovalCommand,
    }): CancelablePromise<ApiResponse_UndoEntry_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/projects/{project_id}/story-identities/unlink',
            path: {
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
     * 移除无有效引用的项目身份
     * @returns ApiResponse_RemovalReceipt_ Successful Response
     * @throws ApiError
     */
    public static commitIdentityRemoval({
        projectId,
        requestBody,
    }: {
        projectId: string,
        requestBody: RemovalCommand,
    }): CancelablePromise<ApiResponse_RemovalReceipt_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/projects/{project_id}/story-identities/remove',
            path: {
                'project_id': projectId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
}

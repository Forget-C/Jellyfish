/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ApiResponse_CandidateResults_ } from '../models/ApiResponse_CandidateResults_';
import type { ApiResponse_StoryIdentity_ } from '../models/ApiResponse_StoryIdentity_';
import type { ApiResponse_StoryList_ } from '../models/ApiResponse_StoryList_';
import type { StorySearchBatch } from '../models/StorySearchBatch';
import type { StoryWrite } from '../models/StoryWrite';
import type { CancelablePromise } from '../core/CancelablePromise';
import { OpenAPI } from '../core/OpenAPI';
import { request as __request } from '../core/request';
export class StudioStoryIdentitiesService {
    /**
     * 读取项目故事身份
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
}

/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ApiResponse_CommonNeighbors_ } from '../models/ApiResponse_CommonNeighbors_';
import type { ApiResponse_DirectRelations_ } from '../models/ApiResponse_DirectRelations_';
import type { ApiResponse_StoryPaths_ } from '../models/ApiResponse_StoryPaths_';
import type { ApiResponse_StoryRelation_ } from '../models/ApiResponse_StoryRelation_';
import type { DirectQuery } from '../models/DirectQuery';
import type { NeighborQuery } from '../models/NeighborQuery';
import type { PathQuery } from '../models/PathQuery';
import type { RelationWrite } from '../models/RelationWrite';
import type { CancelablePromise } from '../core/CancelablePromise';
import { OpenAPI } from '../core/OpenAPI';
import { request as __request } from '../core/request';
export class StudioStoryRelationsService {
    /**
     * 从身份查阅正式关系
     * @returns ApiResponse_DirectRelations_ Successful Response
     * @throws ApiError
     */
    public static directStoryRelations({
        identity,
        projectId,
    }: {
        identity: string,
        projectId: string,
    }): CancelablePromise<ApiResponse_DirectRelations_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/projects/{project_id}/story-relations/{identity}',
            path: {
                'identity': identity,
                'project_id': projectId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * 提交项目关系设定
     * @returns ApiResponse_StoryRelation_ Successful Response
     * @throws ApiError
     */
    public static saveStoryRelation({
        projectId,
        requestBody,
    }: {
        projectId: string,
        requestBody: RelationWrite,
    }): CancelablePromise<ApiResponse_StoryRelation_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/projects/{project_id}/story-relations',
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
     * 筛选一跳正式关系
     * @returns ApiResponse_DirectRelations_ Successful Response
     * @throws ApiError
     */
    public static queryStoryRelations({
        projectId,
        requestBody,
    }: {
        projectId: string,
        requestBody: DirectQuery,
    }): CancelablePromise<ApiResponse_DirectRelations_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/projects/{project_id}/story-relations/query',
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
     * 仅供核对的暂停关系
     * @returns ApiResponse_DirectRelations_ Successful Response
     * @throws ApiError
     */
    public static pausedStoryRelations({
        projectId,
        requestBody,
    }: {
        projectId: string,
        requestBody: DirectQuery,
    }): CancelablePromise<ApiResponse_DirectRelations_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/projects/{project_id}/story-relations/paused',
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
     * 查阅限定跳数内的最短关系路径
     * @returns ApiResponse_StoryPaths_ Successful Response
     * @throws ApiError
     */
    public static findStoryPaths({
        projectId,
        requestBody,
    }: {
        projectId: string,
        requestBody: PathQuery,
    }): CancelablePromise<ApiResponse_StoryPaths_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/projects/{project_id}/story-relations/paths',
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
     * 查阅共同联系和共同有效时期
     * @returns ApiResponse_CommonNeighbors_ Successful Response
     * @throws ApiError
     */
    public static findCommonNeighbors({
        projectId,
        requestBody,
    }: {
        projectId: string,
        requestBody: NeighborQuery,
    }): CancelablePromise<ApiResponse_CommonNeighbors_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/projects/{project_id}/story-relations/common',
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

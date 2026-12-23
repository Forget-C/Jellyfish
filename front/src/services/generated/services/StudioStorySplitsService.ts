/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ApiResponse_list_SplitReceipt__ } from '../models/ApiResponse_list_SplitReceipt__';
import type { ApiResponse_SplitPreview_ } from '../models/ApiResponse_SplitPreview_';
import type { ApiResponse_SplitReceipt_ } from '../models/ApiResponse_SplitReceipt_';
import type { SplitCommand } from '../models/SplitCommand';
import type { SplitTarget } from '../models/SplitTarget';
import type { CancelablePromise } from '../core/CancelablePromise';
import { OpenAPI } from '../core/OpenAPI';
import { request as __request } from '../core/request';
export class StudioStorySplitsService {
    /**
     * 按出处核对身份拆分范围
     * @returns ApiResponse_SplitPreview_ Successful Response
     * @throws ApiError
     */
    public static previewStorySplit({
        projectId,
        requestBody,
    }: {
        projectId: string,
        requestBody: SplitTarget,
    }): CancelablePromise<ApiResponse_SplitPreview_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/projects/{project_id}/story-splits/preview',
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
     * 确认身份拆分
     * @returns ApiResponse_SplitReceipt_ Successful Response
     * @throws ApiError
     */
    public static commitStorySplit({
        projectId,
        requestBody,
    }: {
        projectId: string,
        requestBody: SplitCommand,
    }): CancelablePromise<ApiResponse_SplitReceipt_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/projects/{project_id}/story-splits',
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
     * 查阅身份拆分与待核对归属
     * @returns ApiResponse_list_SplitReceipt__ Successful Response
     * @throws ApiError
     */
    public static storySplitHistory({
        identityId,
        projectId,
    }: {
        identityId: string,
        projectId: string,
    }): CancelablePromise<ApiResponse_list_SplitReceipt__> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/projects/{project_id}/story-splits/{identity_id}',
            path: {
                'identity_id': identityId,
                'project_id': projectId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
}

/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ApiResponse_EvidenceReport_ } from '../models/ApiResponse_EvidenceReport_';
import type { ApiResponse_EvidenceWrite_ } from '../models/ApiResponse_EvidenceWrite_';
import type { ApiResponse_list_StoryConcern__ } from '../models/ApiResponse_list_StoryConcern__';
import type { ApiResponse_ReviewReceipt_ } from '../models/ApiResponse_ReviewReceipt_';
import type { ApiResponse_SourceReceipt_ } from '../models/ApiResponse_SourceReceipt_';
import type { EvidenceWrite } from '../models/EvidenceWrite';
import type { ReviewWrite } from '../models/ReviewWrite';
import type { SourceWrite } from '../models/SourceWrite';
import type { CancelablePromise } from '../core/CancelablePromise';
import { OpenAPI } from '../core/OpenAPI';
import { request as __request } from '../core/request';
export class StudioStoryEvidenceService {
    /**
     * 按事实查证创作者决定
     * @returns ApiResponse_EvidenceReport_ Successful Response
     * @throws ApiError
     */
    public static storyEvidence({
        kind,
        subjectId,
        projectId,
    }: {
        kind: 'identity' | 'relation',
        subjectId: string,
        projectId: string,
    }): CancelablePromise<ApiResponse_EvidenceReport_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/projects/{project_id}/story-evidence/{kind}/{subject_id}',
            path: {
                'kind': kind,
                'subject_id': subjectId,
                'project_id': projectId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * 为单项事实补充一组依据
     * @returns ApiResponse_EvidenceWrite_ Successful Response
     * @throws ApiError
     */
    public static addStoryEvidence({
        kind,
        subjectId,
        projectId,
        requestBody,
    }: {
        kind: 'identity' | 'relation',
        subjectId: string,
        projectId: string,
        requestBody: EvidenceWrite,
    }): CancelablePromise<ApiResponse_EvidenceWrite_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/projects/{project_id}/story-evidence/{kind}/{subject_id}',
            path: {
                'kind': kind,
                'subject_id': subjectId,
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
     * 核对反证与人工决定
     * @returns ApiResponse_ReviewReceipt_ Successful Response
     * @throws ApiError
     */
    public static reviewStoryFact({
        kind,
        subjectId,
        projectId,
        requestBody,
    }: {
        kind: 'identity' | 'relation',
        subjectId: string,
        projectId: string,
        requestBody: ReviewWrite,
    }): CancelablePromise<ApiResponse_ReviewReceipt_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/projects/{project_id}/story-evidence/{kind}/{subject_id}/review',
            path: {
                'kind': kind,
                'subject_id': subjectId,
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
     * 撤回或恢复单项事实的出处
     * @returns ApiResponse_SourceReceipt_ Successful Response
     * @throws ApiError
     */
    public static changeStorySource({
        kind,
        subjectId,
        projectId,
        requestBody,
    }: {
        kind: 'identity' | 'relation',
        subjectId: string,
        projectId: string,
        requestBody: SourceWrite,
    }): CancelablePromise<ApiResponse_SourceReceipt_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/projects/{project_id}/story-evidence/{kind}/{subject_id}/source',
            path: {
                'kind': kind,
                'subject_id': subjectId,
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
     * 查阅项目待核对事项
     * @returns ApiResponse_list_StoryConcern__ Successful Response
     * @throws ApiError
     */
    public static storyReviewQueue({
        projectId,
    }: {
        projectId: string,
    }): CancelablePromise<ApiResponse_list_StoryConcern__> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/projects/{project_id}/story-evidence/queue',
            path: {
                'project_id': projectId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
}

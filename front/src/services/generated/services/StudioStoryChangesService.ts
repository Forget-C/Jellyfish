/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ApiResponse_list_UndoEntry__ } from '../models/ApiResponse_list_UndoEntry__';
import type { ApiResponse_StoryChangeReceipt_ } from '../models/ApiResponse_StoryChangeReceipt_';
import type { ApiResponse_StoryPreview_ } from '../models/ApiResponse_StoryPreview_';
import type { ApiResponse_UndoPreview_ } from '../models/ApiResponse_UndoPreview_';
import type { ApiResponse_UndoReceipt_ } from '../models/ApiResponse_UndoReceipt_';
import type { StoryCommit } from '../models/StoryCommit';
import type { StoryProposal } from '../models/StoryProposal';
import type { UndoCommand } from '../models/UndoCommand';
import type { CancelablePromise } from '../core/CancelablePromise';
import { OpenAPI } from '../core/OpenAPI';
import { request as __request } from '../core/request';
export class StudioStoryChangesService {
    /**
     * 核对关系修订与解除范围
     * @returns ApiResponse_StoryPreview_ Successful Response
     * @throws ApiError
     */
    public static previewStoryChanges({
        projectId,
        requestBody,
    }: {
        projectId: string,
        requestBody: StoryProposal,
    }): CancelablePromise<ApiResponse_StoryPreview_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/projects/{project_id}/story-changes/preview',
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
     * 确认一批项目关系变更
     * @returns ApiResponse_StoryChangeReceipt_ Successful Response
     * @throws ApiError
     */
    public static commitStoryChanges({
        projectId,
        requestBody,
    }: {
        projectId: string,
        requestBody: StoryCommit,
    }): CancelablePromise<ApiResponse_StoryChangeReceipt_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/projects/{project_id}/story-changes',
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
     * 读取项目最近 30 次可撤销操作
     * @returns ApiResponse_list_UndoEntry__ Successful Response
     * @throws ApiError
     */
    public static listStoryUndo({
        projectId,
    }: {
        projectId: string,
    }): CancelablePromise<ApiResponse_list_UndoEntry__> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/projects/{project_id}/story-changes/undo',
            path: {
                'project_id': projectId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * 确认撤销选中的决定
     * @returns ApiResponse_UndoReceipt_ Successful Response
     * @throws ApiError
     */
    public static commitStoryUndo({
        projectId,
        requestBody,
    }: {
        projectId: string,
        requestBody: UndoCommand,
    }): CancelablePromise<ApiResponse_UndoReceipt_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/projects/{project_id}/story-changes/undo',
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
     * 核对原值与后续修改
     * @returns ApiResponse_UndoPreview_ Successful Response
     * @throws ApiError
     */
    public static previewStoryUndo({
        changeId,
        projectId,
    }: {
        changeId: string,
        projectId: string,
    }): CancelablePromise<ApiResponse_UndoPreview_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/projects/{project_id}/story-changes/undo/{change_id}',
            path: {
                'change_id': changeId,
                'project_id': projectId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
}

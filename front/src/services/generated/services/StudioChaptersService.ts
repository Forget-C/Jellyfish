/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ApiResponse_ChapterRead_ } from '../models/ApiResponse_ChapterRead_';
import type { ApiResponse_NoneType_ } from '../models/ApiResponse_NoneType_';
import type { ApiResponse_PaginatedData_ChapterRead__ } from '../models/ApiResponse_PaginatedData_ChapterRead__';
import type { ApiResponse_TaskCreatedRead_ } from '../models/ApiResponse_TaskCreatedRead_';
import type { ChapterConsistencyRequest } from '../models/ChapterConsistencyRequest';
import type { ChapterCreate } from '../models/ChapterCreate';
import type { ChapterRepairRequest } from '../models/ChapterRepairRequest';
import type { ChapterSimplificationRequest } from '../models/ChapterSimplificationRequest';
import type { ChapterUpdate } from '../models/ChapterUpdate';
import type { TaskRetryRequest } from '../models/TaskRetryRequest';
import type { CancelablePromise } from '../core/CancelablePromise';
import { OpenAPI } from '../core/OpenAPI';
import { request as __request } from '../core/request';
export class StudioChaptersService {
    /**
     * Create Chapter Simplification Task
     * 提交章节原文或当前草稿的精简任务。
     * @returns ApiResponse_TaskCreatedRead_ Successful Response
     * @throws ApiError
     */
    public static createChapterSimplificationTask({
        chapterId,
        requestBody,
    }: {
        chapterId: string,
        requestBody: ChapterSimplificationRequest,
    }): CancelablePromise<ApiResponse_TaskCreatedRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters/{chapter_id}/simplification/tasks',
            path: {
                'chapter_id': chapterId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Retry Chapter Simplification Task
     * 沿用原先受理的章节精简输入创建新任务。
     * @returns ApiResponse_TaskCreatedRead_ Successful Response
     * @throws ApiError
     */
    public static retryChapterSimplificationTask({
        chapterId,
        taskId,
        requestBody,
    }: {
        chapterId: string,
        taskId: string,
        requestBody: TaskRetryRequest,
    }): CancelablePromise<ApiResponse_TaskCreatedRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters/{chapter_id}/simplification/tasks/{task_id}/retry',
            path: {
                'chapter_id': chapterId,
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
     * Create Chapter Consistency Check Task
     * 提交章节原文和当前补充解释的一致性检查。
     * @returns ApiResponse_TaskCreatedRead_ Successful Response
     * @throws ApiError
     */
    public static createChapterConsistencyCheckTask({
        chapterId,
        requestBody,
    }: {
        chapterId: string,
        requestBody: ChapterConsistencyRequest,
    }): CancelablePromise<ApiResponse_TaskCreatedRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters/{chapter_id}/consistency-check/tasks',
            path: {
                'chapter_id': chapterId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Create Chapter Optimization Task
     * 提交基于已确认异常的限域原文修复。
     * @returns ApiResponse_TaskCreatedRead_ Successful Response
     * @throws ApiError
     */
    public static createChapterOptimizationTask({
        chapterId,
        requestBody,
    }: {
        chapterId: string,
        requestBody: ChapterRepairRequest,
    }): CancelablePromise<ApiResponse_TaskCreatedRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters/{chapter_id}/optimization/tasks',
            path: {
                'chapter_id': chapterId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * 章节列表（分页）
     * @returns ApiResponse_PaginatedData_ChapterRead__ Successful Response
     * @throws ApiError
     */
    public static listChaptersApiV1StudioChaptersGet({
        projectId,
        q,
        order,
        isDesc = false,
        page = 1,
        pageSize = 10,
    }: {
        /**
         * 按项目过滤
         */
        projectId?: (string | null),
        /**
         * 关键字，过滤 title/summary
         */
        q?: (string | null),
        /**
         * 排序字段
         */
        order?: (string | null),
        /**
         * 是否倒序
         */
        isDesc?: boolean,
        page?: number,
        pageSize?: number,
    }): CancelablePromise<ApiResponse_PaginatedData_ChapterRead__> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/chapters',
            query: {
                'project_id': projectId,
                'q': q,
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
     * 创建章节
     * @returns ApiResponse_ChapterRead_ Successful Response
     * @throws ApiError
     */
    public static createChapterApiV1StudioChaptersPost({
        requestBody,
    }: {
        requestBody: ChapterCreate,
    }): CancelablePromise<ApiResponse_ChapterRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters',
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * 获取章节
     * @returns ApiResponse_ChapterRead_ Successful Response
     * @throws ApiError
     */
    public static getChapterApiV1StudioChaptersChapterIdGet({
        chapterId,
    }: {
        chapterId: string,
    }): CancelablePromise<ApiResponse_ChapterRead_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/chapters/{chapter_id}',
            path: {
                'chapter_id': chapterId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * 更新章节
     * @returns ApiResponse_ChapterRead_ Successful Response
     * @throws ApiError
     */
    public static updateChapterApiV1StudioChaptersChapterIdPatch({
        chapterId,
        requestBody,
    }: {
        chapterId: string,
        requestBody: ChapterUpdate,
    }): CancelablePromise<ApiResponse_ChapterRead_> {
        return __request(OpenAPI, {
            method: 'PATCH',
            url: '/api/v1/studio/chapters/{chapter_id}',
            path: {
                'chapter_id': chapterId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * 删除章节
     * @returns ApiResponse_NoneType_ Successful Response
     * @throws ApiError
     */
    public static deleteChapterApiV1StudioChaptersChapterIdDelete({
        chapterId,
    }: {
        chapterId: string,
    }): CancelablePromise<ApiResponse_NoneType_> {
        return __request(OpenAPI, {
            method: 'DELETE',
            url: '/api/v1/studio/chapters/{chapter_id}',
            path: {
                'chapter_id': chapterId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
}

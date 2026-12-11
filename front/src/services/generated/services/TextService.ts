/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ApiResponse_TaskCreatedRead_ } from '../models/ApiResponse_TaskCreatedRead_';
import type { ChapterConsistencyRequest } from '../models/ChapterConsistencyRequest';
import type { ChapterRepairRequest } from '../models/ChapterRepairRequest';
import type { TextSimplificationRequest } from '../models/TextSimplificationRequest';
import type { CancelablePromise } from '../core/CancelablePromise';
import { OpenAPI } from '../core/OpenAPI';
import { request as __request } from '../core/request';
export class TextService {
    /**
     * Create Text Simplification Task
     * 受理当前编辑文本，章节身份可选。
     * @returns ApiResponse_TaskCreatedRead_ Successful Response
     * @throws ApiError
     */
    public static createTextSimplificationTask({
        requestBody,
    }: {
        requestBody: TextSimplificationRequest,
    }): CancelablePromise<ApiResponse_TaskCreatedRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/text/simplification/tasks',
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Create Text Consistency Check Task
     * 提交章节原文和当前补充解释的一致性检查。
     * @returns ApiResponse_TaskCreatedRead_ Successful Response
     * @throws ApiError
     */
    public static createTextConsistencyCheckTask({
        requestBody,
    }: {
        requestBody: ChapterConsistencyRequest,
    }): CancelablePromise<ApiResponse_TaskCreatedRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/text/consistency-check/tasks',
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Create Text Optimization Task
     * 提交基于已确认异常的限域原文修复。
     * @returns ApiResponse_TaskCreatedRead_ Successful Response
     * @throws ApiError
     */
    public static createTextOptimizationTask({
        requestBody,
    }: {
        requestBody: ChapterRepairRequest,
    }): CancelablePromise<ApiResponse_TaskCreatedRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/text/optimization/tasks',
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
}

/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ApiResponse_NovelImportRead_ } from '../models/ApiResponse_NovelImportRead_';
import type { ApiResponse_NovelPreviewRead_ } from '../models/ApiResponse_NovelPreviewRead_';
import type { NovelImportRequest } from '../models/NovelImportRequest';
import type { NovelPreviewRequest } from '../models/NovelPreviewRequest';
import type { CancelablePromise } from '../core/CancelablePromise';
import { OpenAPI } from '../core/OpenAPI';
import { request as __request } from '../core/request';
export class StudioNovelsService {
    /**
     * 解析小说并预览章节切分
     * 只做切分，不写库。供前端在导入前确认章节数与标题。
     * @returns ApiResponse_NovelPreviewRead_ Successful Response
     * @throws ApiError
     */
    public static previewNovelApiV1StudioNovelsPreviewPost({
        requestBody,
    }: {
        requestBody: NovelPreviewRequest,
    }): CancelablePromise<ApiResponse_NovelPreviewRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/novels/preview',
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * 导入整本小说并批量创建章节
     * 切分全文并批量建章。
     *
     * 支持两种目标，均在本次请求的事务内完成：
     *
     * - ``project_id``：导入到已有项目，章节序号接在该项目已有章节之后；
     * - ``project``：同时新建项目与章节，避免"建完立刻导入"踩到提交窗口。
     * @returns ApiResponse_NovelImportRead_ Successful Response
     * @throws ApiError
     */
    public static importNovelApiV1StudioNovelsImportPost({
        requestBody,
    }: {
        requestBody: NovelImportRequest,
    }): CancelablePromise<ApiResponse_NovelImportRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/novels/import',
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
}

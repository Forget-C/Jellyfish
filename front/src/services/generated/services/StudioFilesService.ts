/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ApiResponse_bool_ } from '../models/ApiResponse_bool_';
import type { ApiResponse_dict_ } from '../models/ApiResponse_dict_';
import type { ApiResponse_dict_str__str__ } from '../models/ApiResponse_dict_str__str__';
import type { ApiResponse_FileBatchReceipt_ } from '../models/ApiResponse_FileBatchReceipt_';
import type { ApiResponse_FileDetailRead_ } from '../models/ApiResponse_FileDetailRead_';
import type { ApiResponse_FilePositions_ } from '../models/ApiResponse_FilePositions_';
import type { ApiResponse_FileProjectResult_ } from '../models/ApiResponse_FileProjectResult_';
import type { ApiResponse_FileRead_ } from '../models/ApiResponse_FileRead_';
import type { ApiResponse_list_str__ } from '../models/ApiResponse_list_str__';
import type { ApiResponse_NoneType_ } from '../models/ApiResponse_NoneType_';
import type { ApiResponse_PaginatedData_FileRead__ } from '../models/ApiResponse_PaginatedData_FileRead__';
import type { Body_upload_file_api_api_v1_studio_files_upload_post } from '../models/Body_upload_file_api_api_v1_studio_files_upload_post';
import type { FileBatchManifest } from '../models/FileBatchManifest';
import type { FileType } from '../models/FileType';
import type { FileUpdate } from '../models/FileUpdate';
import type { CancelablePromise } from '../core/CancelablePromise';
import { OpenAPI } from '../core/OpenAPI';
import { request as __request } from '../core/request';
export class StudioFilesService {
    /**
     * Register File Batch
     * 固定本人清单，不受理删除。
     * @returns ApiResponse_NoneType_ Successful Response
     * @throws ApiError
     */
    public static registerFileBatch({
        batchId,
        requestBody,
    }: {
        batchId: string,
        requestBody: FileBatchManifest,
    }): CancelablePromise<ApiResponse_NoneType_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/files/deletion/batches/{batch_id}',
            path: {
                'batch_id': batchId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Skip File Batch Item
     * 本地未保存的选择阻断提交时，在本人原单记录未受理。
     * @returns ApiResponse_NoneType_ Successful Response
     * @throws ApiError
     */
    public static skipFileBatchItem({
        batchId,
        fileId,
    }: {
        batchId: string,
        fileId: string,
    }): CancelablePromise<ApiResponse_NoneType_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/files/deletion/batches/{batch_id}/skip/{file_id}',
            path: {
                'batch_id': batchId,
                'file_id': fileId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Read File Batch
     * 按批号查回本人在此入口发起的申请，省略时返回最新一单。
     * @returns ApiResponse_FileBatchReceipt_ Successful Response
     * @throws ApiError
     */
    public static readFileBatch({
        projectId,
        batchId,
    }: {
        projectId?: (string | null),
        batchId?: (string | null),
    }): CancelablePromise<ApiResponse_FileBatchReceipt_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/files/deletion/batches',
            query: {
                'project_id': projectId,
                'batch_id': batchId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * File Selection
     * 固定当前筛选命中的可见文件身份，不授予删除或下载资格。
     * @returns ApiResponse_list_str__ Successful Response
     * @throws ApiError
     */
    public static fileSelection({
        sharedOnly = false,
        generatedFrom,
        generatedUntil,
        minSizeBytes,
        maxSizeBytes,
        shortcut,
        usageStatus,
        q,
        search,
        tag,
        projectId,
        fileType,
        chapterId,
        canvasId,
        chapterTitle,
    }: {
        /**
         * 仅列出无项目专属归属的原件
         */
        sharedOnly?: boolean,
        /**
         * 生成输出登记时间下限，含端点，须带时区
         */
        generatedFrom?: (string | null),
        /**
         * 生成输出登记时间上限，含端点，须带时区
         */
        generatedUntil?: (string | null),
        /**
         * 最小字节数，含端点
         */
        minSizeBytes?: (number | null),
        /**
         * 最大字节数，含端点
         */
        maxSizeBytes?: (number | null),
        /**
         * 未选用历史成果或来源卡已删除
         */
        shortcut?: ('unselected' | 'deleted_card' | null),
        /**
         * 未使用包含已核清的仅历史项
         */
        usageStatus?: ('unused' | 'history' | 'in_use' | null),
        /**
         * 关键字，过滤 name
         */
        q?: (string | null),
        /**
         * 显示名称或单个标签包含文本，忽略大小写
         */
        search?: (string | null),
        /**
         * 精确匹配单个标签
         */
        tag?: (string | null),
        /**
         * 按 file_usages 限定项目；提供后仅返回该项目下有关联记录的文件
         */
        projectId?: (string | null),
        /**
         * 按文件类型筛选
         */
        fileType?: (FileType | null),
        /**
         * 按章节身份筛选
         */
        chapterId?: (string | null),
        /**
         * 按画布身份筛选当前卡片与画布成果
         */
        canvasId?: (string | null),
        /**
         * 章节标题（精确匹配，与 project_id 联用）
         */
        chapterTitle?: (string | null),
    }): CancelablePromise<ApiResponse_list_str__> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/files/selection',
            query: {
                'shared_only': sharedOnly,
                'generated_from': generatedFrom,
                'generated_until': generatedUntil,
                'min_size_bytes': minSizeBytes,
                'max_size_bytes': maxSizeBytes,
                'shortcut': shortcut,
                'usage_status': usageStatus,
                'q': q,
                'search': search,
                'tag': tag,
                'project_id': projectId,
                'file_type': fileType,
                'chapter_id': chapterId,
                'canvas_id': canvasId,
                'chapter_title': chapterTitle,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * 文件列表（分页）
     * @returns ApiResponse_PaginatedData_FileRead__ Successful Response
     * @throws ApiError
     */
    public static listFilesApiApiV1StudioFilesGet({
        order,
        isDesc = false,
        page = 1,
        pageSize = 10,
        sharedOnly = false,
        generatedFrom,
        generatedUntil,
        minSizeBytes,
        maxSizeBytes,
        shortcut,
        usageStatus,
        q,
        search,
        tag,
        projectId,
        fileType,
        chapterId,
        canvasId,
        chapterTitle,
    }: {
        /**
         * name、created_at、updated_at、generated_at 或 size_bytes，生成时间和大小未知值置尾
         */
        order?: (string | null),
        isDesc?: boolean,
        page?: number,
        pageSize?: number,
        /**
         * 仅列出无项目专属归属的原件
         */
        sharedOnly?: boolean,
        /**
         * 生成输出登记时间下限，含端点，须带时区
         */
        generatedFrom?: (string | null),
        /**
         * 生成输出登记时间上限，含端点，须带时区
         */
        generatedUntil?: (string | null),
        /**
         * 最小字节数，含端点
         */
        minSizeBytes?: (number | null),
        /**
         * 最大字节数，含端点
         */
        maxSizeBytes?: (number | null),
        /**
         * 未选用历史成果或来源卡已删除
         */
        shortcut?: ('unselected' | 'deleted_card' | null),
        /**
         * 未使用包含已核清的仅历史项
         */
        usageStatus?: ('unused' | 'history' | 'in_use' | null),
        /**
         * 关键字，过滤 name
         */
        q?: (string | null),
        /**
         * 显示名称或单个标签包含文本，忽略大小写
         */
        search?: (string | null),
        /**
         * 精确匹配单个标签
         */
        tag?: (string | null),
        /**
         * 按 file_usages 限定项目；提供后仅返回该项目下有关联记录的文件
         */
        projectId?: (string | null),
        /**
         * 按文件类型筛选
         */
        fileType?: (FileType | null),
        /**
         * 按章节身份筛选
         */
        chapterId?: (string | null),
        /**
         * 按画布身份筛选当前卡片与画布成果
         */
        canvasId?: (string | null),
        /**
         * 章节标题（精确匹配，与 project_id 联用）
         */
        chapterTitle?: (string | null),
    }): CancelablePromise<ApiResponse_PaginatedData_FileRead__> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/files',
            query: {
                'order': order,
                'is_desc': isDesc,
                'page': page,
                'page_size': pageSize,
                'shared_only': sharedOnly,
                'generated_from': generatedFrom,
                'generated_until': generatedUntil,
                'min_size_bytes': minSizeBytes,
                'max_size_bytes': maxSizeBytes,
                'shortcut': shortcut,
                'usage_status': usageStatus,
                'q': q,
                'search': search,
                'tag': tag,
                'project_id': projectId,
                'file_type': fileType,
                'chapter_id': chapterId,
                'canvas_id': canvasId,
                'chapter_title': chapterTitle,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * List Deletion Failures
     * 仅列出当前仍有权查看且因存储故障待重试的文件。
     * @returns ApiResponse_PaginatedData_FileRead__ Successful Response
     * @throws ApiError
     */
    public static fileDeletionFailures({
        page = 1,
        pageSize = 10,
    }: {
        page?: number,
        pageSize?: number,
    }): CancelablePromise<ApiResponse_PaginatedData_FileRead__> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/files/deletion/failures',
            query: {
                'page': page,
                'page_size': pageSize,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * List File Positions
     * 返回文件目录中可按身份筛选的项目、章节和画布。
     * @returns ApiResponse_FilePositions_ Successful Response
     * @throws ApiError
     */
    public static filePositions({
        projectId,
    }: {
        projectId?: (string | null),
    }): CancelablePromise<ApiResponse_FilePositions_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/files/filters/positions',
            query: {
                'project_id': projectId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * 上传文件并创建 FileItem 记录
     * @returns ApiResponse_FileRead_ Successful Response
     * @throws ApiError
     */
    public static uploadFileApiApiV1StudioFilesUploadPost({
        formData,
        name,
    }: {
        formData: Body_upload_file_api_api_v1_studio_files_upload_post,
        name?: (string | null),
    }): CancelablePromise<ApiResponse_FileRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/files/upload',
            query: {
                'name': name,
            },
            formData: formData,
            mediaType: 'multipart/form-data',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * 下载文件二进制内容
     * 返回整文件或浏览器请求的单段字节。
     * @returns binary Successful Response
     * @throws ApiError
     */
    public static downloadFileApiApiV1StudioFilesFileIdDownloadGet({
        fileId,
        range,
    }: {
        fileId: string,
        range?: (string | null),
    }): CancelablePromise<Blob> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/files/{file_id}/download',
            path: {
                'file_id': fileId,
            },
            headers: {
                'Range': range,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * 读取文件的登记缩略图
     * 重新核实原件访问依据，不接受客户端指定派生路径。
     * @returns binary Successful Response
     * @throws ApiError
     */
    public static fileThumbnailApiApiV1StudioFilesFileIdThumbnailGet({
        fileId,
    }: {
        fileId: string,
    }): CancelablePromise<Blob> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/files/{file_id}/thumbnail',
            path: {
                'file_id': fileId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * 获取对象存储详情（head_object）
     * @returns ApiResponse_dict_ Successful Response
     * @throws ApiError
     */
    public static getFileStorageInfoApiApiV1StudioFilesFileIdStorageInfoGet({
        fileId,
    }: {
        fileId: string,
    }): CancelablePromise<ApiResponse_dict_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/files/{file_id}/storage-info',
            path: {
                'file_id': fileId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * 获取文件详情（元信息 + file_usages）
     * @returns ApiResponse_FileDetailRead_ Successful Response
     * @throws ApiError
     */
    public static getFileDetailApiV1StudioFilesFileIdGet({
        fileId,
    }: {
        fileId: string,
    }): CancelablePromise<ApiResponse_FileDetailRead_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/files/{file_id}',
            path: {
                'file_id': fileId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * 更新文件元信息
     * @returns ApiResponse_FileRead_ Successful Response
     * @throws ApiError
     */
    public static updateFileMetaApiV1StudioFilesFileIdPatch({
        fileId,
        requestBody,
        requestId,
    }: {
        fileId: string,
        requestBody: FileUpdate,
        requestId?: (string | null),
    }): CancelablePromise<ApiResponse_FileRead_> {
        return __request(OpenAPI, {
            method: 'PATCH',
            url: '/api/v1/studio/files/{file_id}',
            path: {
                'file_id': fileId,
            },
            query: {
                'request_id': requestId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * 申请删除文件
     * 须登记本人清单并提交批号才能查回受理结果。旧版无版本的幂等空操作返回 meta.accepted=false。
     * @returns ApiResponse_NoneType_ Successful Response
     * @throws ApiError
     */
    public static deleteFileApiApiV1StudioFilesFileIdDelete({
        fileId,
        projectId,
        confirmedProjectIds,
        confirmedRevision,
        batchId,
        batchRevision,
        confirmedHistory,
    }: {
        fileId: string,
        /**
         * 确认删除的唯一归属项目，省略时沿用全局核对
         */
        projectId?: (string | null),
        /**
         * 全局核对多个归属时逐项提交已确认的全部项目编号
         */
        confirmedProjectIds?: (Array<string> | null),
        /**
         * 按项目归属删除时须提交详情返回的非空 deletion_revision
         */
        confirmedRevision?: (string | null),
        /**
         * 固定本人清单的申请号，须同时提交原件核对版本
         */
        batchId?: (string | null),
        /**
         * 本人在批量清单确认的该原件版本，另须提交对应归属及历史确认
         */
        batchRevision?: (string | null),
        /**
         * 额外核对后明确纳入此版本的历史影响，默认排除
         */
        confirmedHistory?: (string | null),
    }): CancelablePromise<ApiResponse_NoneType_> {
        return __request(OpenAPI, {
            method: 'DELETE',
            url: '/api/v1/studio/files/{file_id}',
            path: {
                'file_id': fileId,
            },
            query: {
                'project_id': projectId,
                'confirmed_project_ids': confirmedProjectIds,
                'confirmed_revision': confirmedRevision,
                'batch_id': batchId,
                'batch_revision': batchRevision,
                'confirmed_history': confirmedHistory,
            },
            errors: {
                409: `文件仍在使用，长期参考仅在全部可见时列出使用对象和解除方法`,
                422: `Validation Error`,
            },
        });
    }
    /**
     * 显式清理画布上传保留关系
     * 仅清理指定项目的上传保留。本项目仍有实际使用时拒绝，保留原件及其他项目的用途。
     * @returns ApiResponse_NoneType_ Successful Response
     * @throws ApiError
     */
    public static releaseUploadRetention({
        fileId,
        projectId,
        requestId,
    }: {
        fileId: string,
        projectId: string,
        requestId?: (string | null),
    }): CancelablePromise<ApiResponse_NoneType_> {
        return __request(OpenAPI, {
            method: 'DELETE',
            url: '/api/v1/studio/files/{file_id}/upload-retention',
            path: {
                'file_id': fileId,
            },
            query: {
                'project_id': projectId,
                'request_id': requestId,
            },
            errors: {
                409: `本项目仍有其他用途，长期参考冲突列出使用对象和解除方法`,
                422: `Validation Error`,
            },
        });
    }
    /**
     * 加入项目，重放返回原请求是否新增归属，当前归属请查回执
     * 仅加入目标项目，不复制原件或原项目业务记录。
     * @returns ApiResponse_bool_ Successful Response
     * @throws ApiError
     */
    public static joinFileProject({
        fileId,
        projectId,
        requestId,
    }: {
        fileId: string,
        projectId: string,
        requestId: string,
    }): CancelablePromise<ApiResponse_bool_> {
        return __request(OpenAPI, {
            method: 'PUT',
            url: '/api/v1/studio/files/{file_id}/projects/{project_id}',
            path: {
                'file_id': fileId,
                'project_id': projectId,
            },
            query: {
                'request_id': requestId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * 仅移除指定项目的文件归属，保留原件
     * @returns ApiResponse_NoneType_ Successful Response
     * @throws ApiError
     */
    public static removeFileProject({
        fileId,
        projectId,
        requestId,
    }: {
        fileId: string,
        projectId: string,
        requestId: string,
    }): CancelablePromise<ApiResponse_NoneType_> {
        return __request(OpenAPI, {
            method: 'DELETE',
            url: '/api/v1/studio/files/{file_id}/projects/{project_id}',
            path: {
                'file_id': fileId,
                'project_id': projectId,
            },
            query: {
                'request_id': requestId,
            },
            errors: {
                409: `本项目仍有使用或保护尚未核清`,
                422: `Validation Error`,
            },
        });
    }
    /**
     * 核实本人归属请求的原始结果和当前归属
     * @returns ApiResponse_FileProjectResult_ Successful Response
     * @throws ApiError
     */
    public static fileProjectResult({
        fileId,
        projectId,
        requestId,
        action,
    }: {
        fileId: string,
        projectId: string,
        requestId: string,
        action: 'join' | 'remove',
    }): CancelablePromise<ApiResponse_FileProjectResult_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/files/{file_id}/projects/{project_id}',
            path: {
                'file_id': fileId,
                'project_id': projectId,
            },
            query: {
                'request_id': requestId,
                'action': action,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * 列出共享原件时可操作的项目
     * 返回项目 ID 与名称，预览不登记归属。
     * @returns ApiResponse_dict_str__str__ Successful Response
     * @throws ApiError
     */
    public static fileJoinTargets({
        fileId,
    }: {
        fileId: string,
    }): CancelablePromise<ApiResponse_dict_str__str__> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/files/{file_id}/projects',
            path: {
                'file_id': fileId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
}

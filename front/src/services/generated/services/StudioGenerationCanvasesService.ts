/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ApiResponse_CanvasAssistantApprovalSetting_ } from '../models/ApiResponse_CanvasAssistantApprovalSetting_';
import type { ApiResponse_CanvasAssistantModelSelection_ } from '../models/ApiResponse_CanvasAssistantModelSelection_';
import type { ApiResponse_CanvasCardOutputs_ } from '../models/ApiResponse_CanvasCardOutputs_';
import type { ApiResponse_CanvasCatalog_ } from '../models/ApiResponse_CanvasCatalog_';
import type { ApiResponse_CanvasCheckPreview_ } from '../models/ApiResponse_CanvasCheckPreview_';
import type { ApiResponse_CanvasCheckReportRead_ } from '../models/ApiResponse_CanvasCheckReportRead_';
import type { ApiResponse_CanvasCompiledInput_ } from '../models/ApiResponse_CanvasCompiledInput_';
import type { ApiResponse_CanvasContentCheckPreview_ } from '../models/ApiResponse_CanvasContentCheckPreview_';
import type { ApiResponse_CanvasDraftSaved_ } from '../models/ApiResponse_CanvasDraftSaved_';
import type { ApiResponse_CanvasFileExportReady_ } from '../models/ApiResponse_CanvasFileExportReady_';
import type { ApiResponse_CanvasFilePage_ } from '../models/ApiResponse_CanvasFilePage_';
import type { ApiResponse_CanvasFileSelection_ } from '../models/ApiResponse_CanvasFileSelection_';
import type { ApiResponse_CanvasJointChoices_ } from '../models/ApiResponse_CanvasJointChoices_';
import type { ApiResponse_CanvasJointPreview_ } from '../models/ApiResponse_CanvasJointPreview_';
import type { ApiResponse_CanvasModelCapability_ } from '../models/ApiResponse_CanvasModelCapability_';
import type { ApiResponse_CanvasModelOptionDetail_ } from '../models/ApiResponse_CanvasModelOptionDetail_';
import type { ApiResponse_CanvasModelOptionPage_ } from '../models/ApiResponse_CanvasModelOptionPage_';
import type { ApiResponse_CanvasPostCheckPreview_ } from '../models/ApiResponse_CanvasPostCheckPreview_';
import type { ApiResponse_CanvasPrecheck_ } from '../models/ApiResponse_CanvasPrecheck_';
import type { ApiResponse_CanvasRead_ } from '../models/ApiResponse_CanvasRead_';
import type { ApiResponse_CanvasResolvedOutput_ } from '../models/ApiResponse_CanvasResolvedOutput_';
import type { ApiResponse_CanvasRunAccepted_ } from '../models/ApiResponse_CanvasRunAccepted_';
import type { ApiResponse_CanvasRunRead_ } from '../models/ApiResponse_CanvasRunRead_';
import type { ApiResponse_CanvasSaved_ } from '../models/ApiResponse_CanvasSaved_';
import type { ApiResponse_CanvasSnapshot_ } from '../models/ApiResponse_CanvasSnapshot_';
import type { ApiResponse_CanvasStreamConnection_ } from '../models/ApiResponse_CanvasStreamConnection_';
import type { ApiResponse_ImageContentCard_ } from '../models/ApiResponse_ImageContentCard_';
import type { ApiResponse_list_CanvasBatchEntry__ } from '../models/ApiResponse_list_CanvasBatchEntry__';
import type { ApiResponse_list_CanvasCheckProduct__ } from '../models/ApiResponse_list_CanvasCheckProduct__';
import type { ApiResponse_list_CanvasCheckReportRead__ } from '../models/ApiResponse_list_CanvasCheckReportRead__';
import type { ApiResponse_list_CanvasSelectionResult__ } from '../models/ApiResponse_list_CanvasSelectionResult__';
import type { ApiResponse_NoneType_ } from '../models/ApiResponse_NoneType_';
import type { ApiResponse_PaginatedData_CanvasSummary__ } from '../models/ApiResponse_PaginatedData_CanvasSummary__';
import type { ApiResponse_Union_CanvasDraftSaved__NoneType__ } from '../models/ApiResponse_Union_CanvasDraftSaved__NoneType__';
import type { ApiResponse_Union_CanvasRunAccepted__NoneType__ } from '../models/ApiResponse_Union_CanvasRunAccepted__NoneType__';
import type { ApiResponse_Union_TextContentCard__ImageContentCard__VideoContentCard__ } from '../models/ApiResponse_Union_TextContentCard__ImageContentCard__VideoContentCard__';
import type { CanvasAssistantApprovalSetting } from '../models/CanvasAssistantApprovalSetting';
import type { CanvasAssistantModelSelection } from '../models/CanvasAssistantModelSelection';
import type { CanvasBatchRun } from '../models/CanvasBatchRun';
import type { CanvasCheckRequest } from '../models/CanvasCheckRequest';
import type { CanvasCreate } from '../models/CanvasCreate';
import type { CanvasDraftSave } from '../models/CanvasDraftSave';
import type { CanvasFileExportRequest } from '../models/CanvasFileExportRequest';
import type { CanvasFrameConfirm } from '../models/CanvasFrameConfirm';
import type { CanvasJointRequest } from '../models/CanvasJointRequest';
import type { CanvasJointRun } from '../models/CanvasJointRun';
import type { CanvasPostCheckRequest } from '../models/CanvasPostCheckRequest';
import type { CanvasPrecheckRequest } from '../models/CanvasPrecheckRequest';
import type { CanvasProcessingRetry } from '../models/CanvasProcessingRetry';
import type { CanvasRename } from '../models/CanvasRename';
import type { CanvasRepairReview } from '../models/CanvasRepairReview';
import type { CanvasRunSubmit } from '../models/CanvasRunSubmit';
import type { CanvasRuntimeEvent } from '../models/CanvasRuntimeEvent';
import type { CanvasSave } from '../models/CanvasSave';
import type { CanvasSelectionItem } from '../models/CanvasSelectionItem';
import type { CanvasVideoFrameRequest } from '../models/CanvasVideoFrameRequest';
import type { FileType } from '../models/FileType';
import type { ModelCategoryKey } from '../models/ModelCategoryKey';
import type { CancelablePromise } from '../core/CancelablePromise';
import { OpenAPI } from '../core/OpenAPI';
import { request as __request } from '../core/request';
export class StudioGenerationCanvasesService {
    /**
     * List Canvases
     * 分页读取独立画布摘要。
     * @returns ApiResponse_PaginatedData_CanvasSummary__ Successful Response
     * @throws ApiError
     */
    public static canvasList({
        q = '',
        page = 1,
        pageSize = 24,
    }: {
        q?: string,
        page?: number,
        pageSize?: number,
    }): CancelablePromise<ApiResponse_PaginatedData_CanvasSummary__> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/generation-canvases',
            query: {
                'q': q,
                'page': page,
                'page_size': pageSize,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Create Canvas
     * 创建不依赖项目的自由画布。
     * @returns ApiResponse_CanvasRead_ Successful Response
     * @throws ApiError
     */
    public static canvasCreate({
        requestBody,
    }: {
        requestBody: CanvasCreate,
    }): CancelablePromise<ApiResponse_CanvasRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/generation-canvases',
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Read Free Draft
     * 读取独立草稿，修订 -1 表示尚未创建。
     * @returns ApiResponse_CanvasRead_ Successful Response
     * @throws ApiError
     */
    public static canvasDraftRead({
        canvasId,
    }: {
        canvasId: string,
    }): CancelablePromise<ApiResponse_CanvasRead_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/generation-canvases/drafts/{canvas_id}',
            path: {
                'canvas_id': canvasId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Save Free Draft
     * 原子创建并保存首份有效内容；未知结果可重放原请求。
     * @returns ApiResponse_CanvasDraftSaved_ Successful Response
     * @throws ApiError
     */
    public static canvasDraftSave({
        canvasId,
        requestBody,
    }: {
        canvasId: string,
        requestBody: CanvasDraftSave,
    }): CancelablePromise<ApiResponse_CanvasDraftSaved_> {
        return __request(OpenAPI, {
            method: 'PUT',
            url: '/api/v1/studio/generation-canvases/drafts/{canvas_id}',
            path: {
                'canvas_id': canvasId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                409: `Conflict`,
                422: `Unprocessable Entity`,
            },
        });
    }
    /**
     * Rename Canvas
     * 按修订重命名独立画布，复用完整保存校验。
     * @returns ApiResponse_CanvasRead_ Successful Response
     * @throws ApiError
     */
    public static canvasRename({
        canvasId,
        requestBody,
    }: {
        canvasId: string,
        requestBody: CanvasRename,
    }): CancelablePromise<ApiResponse_CanvasRead_> {
        return __request(OpenAPI, {
            method: 'PATCH',
            url: '/api/v1/studio/generation-canvases/{canvas_id}/name',
            path: {
                'canvas_id': canvasId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Model Options
     * 查询两种画布可用的选模摘要，显式用途仅在入口要求时传入。
     *
     * video_planning=true 时只查询可规划分镜片段的视频模型，须指定 category=video 且不能传 purpose。
     * @returns ApiResponse_CanvasModelOptionPage_ Successful Response
     * @throws ApiError
     */
    public static canvasModelOptions({
        category,
        videoPlanning = false,
        purpose,
        q = '',
        cursor,
        pageSize = 24,
    }: {
        category: ModelCategoryKey,
        videoPlanning?: boolean,
        purpose?: ('text_to_image' | 'reference_image' | 'edit' | 'text_to_video' | 'first_frame' | 'first_last_frames' | 'key_frames' | 'reference_images' | 'subject_reference' | 'reference_videos' | 'edit_video' | null),
        q?: string,
        cursor?: (string | null),
        pageSize?: number,
    }): CancelablePromise<ApiResponse_CanvasModelOptionPage_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/generation-canvases/model-options',
            query: {
                'category': category,
                'video_planning': videoPlanning,
                'purpose': purpose,
                'q': q,
                'cursor': cursor,
                'page_size': pageSize,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Model Option
     * 读取选定模型的当前有效能力，支持尚未保存的自由画布草稿。
     *
     * video_planning=true 时读取视频模型的分镜规划能力，不保证可运行，生成视频时仍需核对启用状态和凭据。
     * @returns ApiResponse_CanvasModelOptionDetail_ Successful Response
     * @throws ApiError
     */
    public static canvasModelOption({
        modelId,
        videoPlanning = false,
    }: {
        modelId: string,
        videoPlanning?: boolean,
    }): CancelablePromise<ApiResponse_CanvasModelOptionDetail_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/generation-canvases/models/{model_id}/capability',
            path: {
                'model_id': modelId,
            },
            query: {
                'video_planning': videoPlanning,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Enable Model Subject Images
     * 显式启用所选模型的主体图片类型，保留其他声明。
     * @returns ApiResponse_CanvasModelOptionDetail_ Successful Response
     * @throws ApiError
     */
    public static canvasEnableSubjectImages({
        modelId,
    }: {
        modelId: string,
    }): CancelablePromise<ApiResponse_CanvasModelOptionDetail_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/generation-canvases/models/{model_id}/subject-images',
            path: {
                'model_id': modelId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Get Canvas
     * 读取当前文档。
     * @returns ApiResponse_CanvasRead_ Successful Response
     * @throws ApiError
     */
    public static canvasGet({
        canvasId,
        projectId = '',
    }: {
        canvasId: string,
        projectId?: string,
    }): CancelablePromise<ApiResponse_CanvasRead_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/generation-canvases/{canvas_id}',
            path: {
                'canvas_id': canvasId,
            },
            query: {
                'project_id': projectId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Save Canvas
     * CAS 保存完整文档并返回持久原回执。补齐同源兼容候选，新建来源须满足接收模型能力。
     * @returns ApiResponse_CanvasSaved_ Successful Response
     * @throws ApiError
     */
    public static canvasSave({
        canvasId,
        requestBody,
        projectId = '',
    }: {
        canvasId: string,
        requestBody: CanvasSave,
        projectId?: string,
    }): CancelablePromise<ApiResponse_CanvasSaved_> {
        return __request(OpenAPI, {
            method: 'PUT',
            url: '/api/v1/studio/generation-canvases/{canvas_id}',
            path: {
                'canvas_id': canvasId,
            },
            query: {
                'project_id': projectId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                409: `Conflict`,
                422: `Unprocessable Entity`,
            },
        });
    }
    /**
     * Delete Canvas
     * 仅删除已核对修订且没有活动任务的画布。
     * @returns ApiResponse_NoneType_ Successful Response
     * @throws ApiError
     */
    public static canvasDelete({
        canvasId,
        expectedRevision,
        projectId = '',
    }: {
        canvasId: string,
        expectedRevision: number,
        projectId?: string,
    }): CancelablePromise<ApiResponse_NoneType_> {
        return __request(OpenAPI, {
            method: 'DELETE',
            url: '/api/v1/studio/generation-canvases/{canvas_id}',
            path: {
                'canvas_id': canvasId,
            },
            query: {
                'expected_revision': expectedRevision,
                'project_id': projectId,
            },
            errors: {
                409: `Conflict`,
                422: `Validation Error`,
            },
        });
    }
    /**
     * Get Canvas Files
     * 分页读取本画布历次保存的媒体产物。
     * @returns ApiResponse_CanvasFilePage_ Successful Response
     * @throws ApiError
     */
    public static canvasFiles({
        canvasId,
        projectId = '',
        mediaType,
        sourceCardId,
        usageStatus,
        page = 1,
        pageSize = 24,
    }: {
        canvasId: string,
        projectId?: string,
        mediaType?: (FileType | null),
        sourceCardId?: (string | null),
        usageStatus?: ('in_use' | 'unused' | null),
        page?: number,
        pageSize?: number,
    }): CancelablePromise<ApiResponse_CanvasFilePage_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/generation-canvases/{canvas_id}/files',
            path: {
                'canvas_id': canvasId,
            },
            query: {
                'project_id': projectId,
                'media_type': mediaType,
                'source_card_id': sourceCardId,
                'usage_status': usageStatus,
                'page': page,
                'page_size': pageSize,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Select Canvas Files
     * 读取本次筛选命中的完整文件 ID 集合。
     * @returns ApiResponse_CanvasFileSelection_ Successful Response
     * @throws ApiError
     */
    public static canvasFilesSelect({
        canvasId,
        projectId = '',
        mediaType,
        sourceCardId,
        usageStatus,
    }: {
        canvasId: string,
        projectId?: string,
        mediaType?: (FileType | null),
        sourceCardId?: (string | null),
        usageStatus?: ('in_use' | 'unused' | null),
    }): CancelablePromise<ApiResponse_CanvasFileSelection_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/generation-canvases/{canvas_id}/files/selection',
            path: {
                'canvas_id': canvasId,
            },
            query: {
                'project_id': projectId,
                'media_type': mediaType,
                'source_card_id': sourceCardId,
                'usage_status': usageStatus,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Export Canvas Files
     * Prepare complete originals for browser-native download.
     * @returns ApiResponse_CanvasFileExportReady_ Successful Response
     * @throws ApiError
     */
    public static canvasFilesExport({
        canvasId,
        requestBody,
        projectId = '',
    }: {
        canvasId: string,
        requestBody: CanvasFileExportRequest,
        projectId?: string,
    }): CancelablePromise<ApiResponse_CanvasFileExportReady_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/generation-canvases/{canvas_id}/files/export',
            path: {
                'canvas_id': canvasId,
            },
            query: {
                'project_id': projectId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                404: `Not Found`,
                409: `Conflict`,
                422: `Validation Error`,
            },
        });
    }
    /**
     * Download Canvas Files
     * Download the completed export in the same canvas scope and release the artifact.
     * @returns binary Successful Response
     * @throws ApiError
     */
    public static canvasFilesDownload({
        canvasId,
        downloadId,
        projectId = '',
    }: {
        canvasId: string,
        downloadId: string,
        projectId?: string,
    }): CancelablePromise<Blob> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/generation-canvases/{canvas_id}/files/export/{download_id}',
            path: {
                'canvas_id': canvasId,
                'download_id': downloadId,
            },
            query: {
                'project_id': projectId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Set Assistant Model
     * Set the assistant model for this canvas independently of card generation.
     * @returns ApiResponse_CanvasAssistantModelSelection_ Successful Response
     * @throws ApiError
     */
    public static canvasAssistantSetModel({
        canvasId,
        requestBody,
        projectId = '',
        xConversationGeneration,
    }: {
        canvasId: string,
        requestBody: CanvasAssistantModelSelection,
        projectId?: string,
        xConversationGeneration?: number,
    }): CancelablePromise<ApiResponse_CanvasAssistantModelSelection_> {
        return __request(OpenAPI, {
            method: 'PATCH',
            url: '/api/v1/studio/generation-canvases/{canvas_id}/assistant/model',
            path: {
                'canvas_id': canvasId,
            },
            headers: {
                'X-Conversation-Generation': xConversationGeneration,
            },
            query: {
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
     * Set Assistant Approval
     * Set the assistant approval mode for this canvas.
     * @returns ApiResponse_CanvasAssistantApprovalSetting_ Successful Response
     * @throws ApiError
     */
    public static canvasAssistantSetApproval({
        canvasId,
        requestBody,
        projectId = '',
        xConversationGeneration,
    }: {
        canvasId: string,
        requestBody: CanvasAssistantApprovalSetting,
        projectId?: string,
        xConversationGeneration?: number,
    }): CancelablePromise<ApiResponse_CanvasAssistantApprovalSetting_> {
        return __request(OpenAPI, {
            method: 'PATCH',
            url: '/api/v1/studio/generation-canvases/{canvas_id}/assistant/approval',
            path: {
                'canvas_id': canvasId,
            },
            headers: {
                'X-Conversation-Generation': xConversationGeneration,
            },
            query: {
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
     * Canvas Save Receipt
     * 只读核对本人原保存命令。空结果表示待核实，不能据此自动重发。
     * @returns ApiResponse_Union_CanvasDraftSaved__NoneType__ Successful Response
     * @throws ApiError
     */
    public static canvasSaveReceipt({
        canvasId,
        requestBody,
        projectId = '',
    }: {
        canvasId: string,
        requestBody: CanvasDraftSave,
        projectId?: string,
    }): CancelablePromise<ApiResponse_Union_CanvasDraftSaved__NoneType__> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/generation-canvases/{canvas_id}/save-receipt',
            path: {
                'canvas_id': canvasId,
            },
            query: {
                'project_id': projectId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                409: `Conflict`,
                422: `Validation Error`,
            },
        });
    }
    /**
     * Get Model Capability
     * 核实画布归属后返回所选模型的真实输入与参数能力。
     * @returns ApiResponse_CanvasModelCapability_ Successful Response
     * @throws ApiError
     */
    public static canvasModelCapability({
        canvasId,
        modelId,
        projectId = '',
    }: {
        canvasId: string,
        modelId: string,
        projectId?: string,
    }): CancelablePromise<ApiResponse_CanvasModelCapability_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/generation-canvases/{canvas_id}/models/{model_id}/capability',
            path: {
                'canvas_id': canvasId,
                'model_id': modelId,
            },
            query: {
                'project_id': projectId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Compile Canvas Card
     * 读取已保存文档的单次编译预览，不提交执行也不虚构模型输出。
     * @returns ApiResponse_CanvasCompiledInput_ Successful Response
     * @throws ApiError
     */
    public static canvasCompile({
        canvasId,
        cardId,
        projectId = '',
    }: {
        canvasId: string,
        cardId: string,
        projectId?: string,
    }): CancelablePromise<ApiResponse_CanvasCompiledInput_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/generation-canvases/{canvas_id}/cards/{card_id}/compile',
            path: {
                'canvas_id': canvasId,
                'card_id': cardId,
            },
            query: {
                'project_id': projectId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Precheck Canvas
     * 核实已保存单卡的实际输入、模型及配置，返回短期预检凭据。
     * @returns ApiResponse_CanvasPrecheck_ Successful Response
     * @throws ApiError
     */
    public static canvasPrecheck({
        canvasId,
        requestBody,
        projectId = '',
    }: {
        canvasId: string,
        requestBody: CanvasPrecheckRequest,
        projectId?: string,
    }): CancelablePromise<ApiResponse_CanvasPrecheck_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/generation-canvases/{canvas_id}/precheck',
            path: {
                'canvas_id': canvasId,
            },
            query: {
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
     * Canvas Run Receipt
     * 只读核对本人原运行命令，查无回执时不会受理或重新生成。
     * @returns ApiResponse_Union_CanvasRunAccepted__NoneType__ Successful Response
     * @throws ApiError
     */
    public static canvasRunReceipt({
        canvasId,
        requestBody,
        projectId = '',
    }: {
        canvasId: string,
        requestBody: CanvasRunSubmit,
        projectId?: string,
    }): CancelablePromise<ApiResponse_Union_CanvasRunAccepted__NoneType__> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/generation-canvases/{canvas_id}/run-receipt',
            path: {
                'canvas_id': canvasId,
            },
            query: {
                'project_id': projectId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                409: `Conflict`,
                422: `Validation Error`,
            },
        });
    }
    /**
     * Submit Canvas Run
     * 原子受理并返回原或新运行；不在 HTTP 请求中调用供应商。
     * @returns ApiResponse_CanvasRunAccepted_ Successful Response
     * @throws ApiError
     */
    public static canvasRunSubmit({
        canvasId,
        requestBody,
        projectId = '',
    }: {
        canvasId: string,
        requestBody: CanvasRunSubmit,
        projectId?: string,
    }): CancelablePromise<ApiResponse_CanvasRunAccepted_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/generation-canvases/{canvas_id}/runs',
            path: {
                'canvas_id': canvasId,
            },
            query: {
                'project_id': projectId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                409: `Conflict`,
                422: `Validation Error`,
            },
        });
    }
    /**
     * Get Canvas Runtime
     * 读取运行、累计正文和当前输出的一致切点。
     * @returns ApiResponse_CanvasSnapshot_ Successful Response
     * @throws ApiError
     */
    public static canvasRuntime({
        canvasId,
        projectId = '',
    }: {
        canvasId: string,
        projectId?: string,
    }): CancelablePromise<ApiResponse_CanvasSnapshot_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/generation-canvases/{canvas_id}/runtime',
            path: {
                'canvas_id': canvasId,
            },
            query: {
                'project_id': projectId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Canvas Stream Connection
     * 提供 generated client 可获取的公共流连接地址。
     * @returns ApiResponse_CanvasStreamConnection_ Successful Response
     * @throws ApiError
     */
    public static canvasStreamConnection({
        canvasId,
        projectId = '',
    }: {
        canvasId: string,
        projectId?: string,
    }): CancelablePromise<ApiResponse_CanvasStreamConnection_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/generation-canvases/{canvas_id}/events/connection',
            path: {
                'canvas_id': canvasId,
            },
            query: {
                'project_id': projectId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Canvas Events
     * 多运行 SSE；读取事务仅持续一次数据库追读，不随连接存活。
     * @returns CanvasRuntimeEvent Successful Response
     * @throws ApiError
     */
    public static canvasEvents({
        canvasId,
        cursor,
        projectId = '',
    }: {
        canvasId: string,
        cursor?: (number | null),
        projectId?: string,
    }): CancelablePromise<CanvasRuntimeEvent> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/generation-canvases/{canvas_id}/events',
            path: {
                'canvas_id': canvasId,
            },
            query: {
                'cursor': cursor,
                'project_id': projectId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Cancel Canvas Run
     * 取消明确的一轮运行，返回真实节点状态而非提前宣告终态。
     * @returns ApiResponse_CanvasRunRead_ Successful Response
     * @throws ApiError
     */
    public static canvasCancelRun({
        canvasId,
        runId,
        projectId = '',
    }: {
        canvasId: string,
        runId: string,
        projectId?: string,
    }): CancelablePromise<ApiResponse_CanvasRunRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/generation-canvases/{canvas_id}/runs/{run_id}/cancel',
            path: {
                'canvas_id': canvasId,
                'run_id': runId,
            },
            query: {
                'project_id': projectId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Cancel Canvas Node
     * 仅请求取消目标节点，终态由 TaskService 确认。
     * @returns ApiResponse_CanvasRunRead_ Successful Response
     * @throws ApiError
     */
    public static canvasCancelNode({
        canvasId,
        runId,
        nodeId,
        projectId = '',
    }: {
        canvasId: string,
        runId: string,
        nodeId: string,
        projectId?: string,
    }): CancelablePromise<ApiResponse_CanvasRunRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/generation-canvases/{canvas_id}/runs/{run_id}/nodes/{node_id}/cancel',
            path: {
                'canvas_id': canvasId,
                'run_id': runId,
                'node_id': nodeId,
            },
            query: {
                'project_id': projectId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Canvas Output Content
     * 准备独立内容卡；调用方通过已有文档保存队列显式持久化。
     * @returns ApiResponse_Union_TextContentCard__ImageContentCard__VideoContentCard__ Successful Response
     * @throws ApiError
     */
    public static canvasOutputContent({
        canvasId,
        runId,
        nodeId,
        position,
        projectId = '',
    }: {
        canvasId: string,
        runId: string,
        nodeId: string,
        position: number,
        projectId?: string,
    }): CancelablePromise<ApiResponse_Union_TextContentCard__ImageContentCard__VideoContentCard__> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/generation-canvases/{canvas_id}/runs/{run_id}/nodes/{node_id}/outputs/{position}/content',
            path: {
                'canvas_id': canvasId,
                'run_id': runId,
                'node_id': nodeId,
                'position': position,
            },
            query: {
                'project_id': projectId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Prepare Video Frame
     * 准备视频选帧素材，调用方可和采用关系一起保存。
     * @returns ApiResponse_ImageContentCard_ Successful Response
     * @throws ApiError
     */
    public static canvasPrepareVideoFrame({
        canvasId,
        requestBody,
        projectId = '',
    }: {
        canvasId: string,
        requestBody: CanvasVideoFrameRequest,
        projectId?: string,
    }): CancelablePromise<ApiResponse_ImageContentCard_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/generation-canvases/{canvas_id}/video-frames',
            path: {
                'canvas_id': canvasId,
            },
            query: {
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
     * Confirm Canvas Frame
     * 在手选帧卡固定画面，保留已受理下游使用的原图。
     * @returns ApiResponse_CanvasResolvedOutput_ Successful Response
     * @throws ApiError
     */
    public static canvasConfirmFrame({
        canvasId,
        cardId,
        requestBody,
        projectId = '',
    }: {
        canvasId: string,
        cardId: string,
        requestBody: CanvasFrameConfirm,
        projectId?: string,
    }): CancelablePromise<ApiResponse_CanvasResolvedOutput_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/generation-canvases/{canvas_id}/cards/{card_id}/frames/confirm',
            path: {
                'canvas_id': canvasId,
                'card_id': cardId,
            },
            query: {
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
     * Retry Canvas Processing
     * 重新提交当前来源的失败尝试。
     * @returns ApiResponse_CanvasResolvedOutput_ Successful Response
     * @throws ApiError
     */
    public static canvasRetryProcessing({
        canvasId,
        cardId,
        requestBody,
        projectId = '',
    }: {
        canvasId: string,
        cardId: string,
        requestBody: CanvasProcessingRetry,
        projectId?: string,
    }): CancelablePromise<ApiResponse_CanvasResolvedOutput_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/generation-canvases/{canvas_id}/cards/{card_id}/processing/retry',
            path: {
                'canvas_id': canvasId,
                'card_id': cardId,
            },
            query: {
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
     * Get Card Outputs
     * 展示已保存修订的明确出口及直接候选，不修改绑定。
     * @returns ApiResponse_CanvasCardOutputs_ Successful Response
     * @throws ApiError
     */
    public static canvasCardOutputs({
        canvasId,
        cardId,
        projectId = '',
    }: {
        canvasId: string,
        cardId: string,
        projectId?: string,
    }): CancelablePromise<ApiResponse_CanvasCardOutputs_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/generation-canvases/{canvas_id}/cards/{card_id}/outputs',
            path: {
                'canvas_id': canvasId,
                'card_id': cardId,
            },
            query: {
                'project_id': projectId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Get Free Canvas Catalog
     * 新建独立画布使用与已有独立画布相同的卡片目录。
     * @returns ApiResponse_CanvasCatalog_ Successful Response
     * @throws ApiError
     */
    public static freeCanvasCatalog(): CancelablePromise<ApiResponse_CanvasCatalog_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/generation-canvases/catalog/free',
        });
    }
    /**
     * Get Canvas Catalog
     * 核实画布归属后提供卡片、兼容用途、采用策略及单值输入约束。
     * @returns ApiResponse_CanvasCatalog_ Successful Response
     * @throws ApiError
     */
    public static canvasCatalog({
        canvasId,
        projectId = '',
    }: {
        canvasId: string,
        projectId?: string,
    }): CancelablePromise<ApiResponse_CanvasCatalog_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/generation-canvases/{canvas_id}/catalog',
            path: {
                'canvas_id': canvasId,
            },
            query: {
                'project_id': projectId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Preview Canvas Check
     * 按生成卡或验收卡入口查看已保存目标的实际输入与可用检查项。
     * @returns ApiResponse_CanvasCheckPreview_ Successful Response
     * @throws ApiError
     */
    public static canvasCheckPreview({
        canvasId,
        cardId,
        targetCardId,
        checkModelId,
        projectId = '',
    }: {
        canvasId: string,
        cardId: string,
        targetCardId?: (string | null),
        checkModelId?: (string | null),
        projectId?: string,
    }): CancelablePromise<ApiResponse_CanvasCheckPreview_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/generation-canvases/{canvas_id}/checks/{card_id}',
            path: {
                'canvas_id': canvasId,
                'card_id': cardId,
            },
            query: {
                'target_card_id': targetCardId,
                'check_model_id': checkModelId,
                'project_id': projectId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Run Canvas Check
     * 执行用户选择的检查范围，写入独立报告。
     * @returns ApiResponse_CanvasCheckReportRead_ Successful Response
     * @throws ApiError
     */
    public static canvasCheckRun({
        canvasId,
        cardId,
        requestBody,
        projectId = '',
    }: {
        canvasId: string,
        cardId: string,
        requestBody: CanvasCheckRequest,
        projectId?: string,
    }): CancelablePromise<ApiResponse_CanvasCheckReportRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/generation-canvases/{canvas_id}/checks/{card_id}/runs',
            path: {
                'canvas_id': canvasId,
                'card_id': cardId,
            },
            query: {
                'project_id': projectId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                409: `Conflict`,
                422: `Unprocessable Entity`,
            },
        });
    }
    /**
     * Preview Check Batch
     * 按阶段列出逐份验收材料、实际依据、可用性与预计调用。
     * @returns ApiResponse_list_CanvasBatchEntry__ Successful Response
     * @throws ApiError
     */
    public static canvasCheckBatchPreview({
        canvasId,
        cardId,
        stage,
        checkModelId,
        versionKeys,
        quality,
        projectId = '',
    }: {
        canvasId: string,
        cardId: string,
        stage: string,
        checkModelId?: (string | null),
        versionKeys?: (Array<string> | null),
        quality?: ('artifacts' | 'continuity' | 'motion' | 'consistency' | null),
        projectId?: string,
    }): CancelablePromise<ApiResponse_list_CanvasBatchEntry__> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/generation-canvases/{canvas_id}/checks/{card_id}/batch',
            path: {
                'canvas_id': canvasId,
                'card_id': cardId,
            },
            query: {
                'stage': stage,
                'check_model_id': checkModelId,
                'version_keys': versionKeys,
                'quality': quality,
                'project_id': projectId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Run Check Batch
     * 按确认顺序逐份受理并返回独立报告。
     * @returns ApiResponse_list_CanvasCheckReportRead__ Successful Response
     * @throws ApiError
     */
    public static canvasCheckBatchRun({
        canvasId,
        cardId,
        requestBody,
        projectId = '',
    }: {
        canvasId: string,
        cardId: string,
        requestBody: CanvasBatchRun,
        projectId?: string,
    }): CancelablePromise<ApiResponse_list_CanvasCheckReportRead__> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/generation-canvases/{canvas_id}/checks/{card_id}/batch/runs',
            path: {
                'canvas_id': canvasId,
                'card_id': cardId,
            },
            query: {
                'project_id': projectId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                409: `Conflict`,
                422: `Unprocessable Entity`,
            },
        });
    }
    /**
     * Get Canvas Check Reports
     * 在当前画布按生成目标读取报告，验收卡还保留本卡过去发起的报告。
     * @returns ApiResponse_list_CanvasCheckReportRead__ Successful Response
     * @throws ApiError
     */
    public static canvasCheckReports({
        canvasId,
        cardId,
        projectId = '',
    }: {
        canvasId: string,
        cardId: string,
        projectId?: string,
    }): CancelablePromise<ApiResponse_list_CanvasCheckReportRead__> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/generation-canvases/{canvas_id}/checks/{card_id}/reports',
            path: {
                'canvas_id': canvasId,
                'card_id': cardId,
            },
            query: {
                'project_id': projectId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Canvas Joint Choices
     * 读取联合验收可选产物与当前镜头的连续制作顺序。
     * @returns ApiResponse_CanvasJointChoices_ Successful Response
     * @throws ApiError
     */
    public static canvasJointChoices({
        canvasId,
        cardId,
        projectId = '',
    }: {
        canvasId: string,
        cardId: string,
        projectId?: string,
    }): CancelablePromise<ApiResponse_CanvasJointChoices_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/generation-canvases/{canvas_id}/checks/{card_id}/joint',
            path: {
                'canvas_id': canvasId,
                'card_id': cardId,
            },
            query: {
                'project_id': projectId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Canvas Joint Preview
     * 仅核对用户选择的产物顺序、观察范围和预计调用。
     * @returns ApiResponse_CanvasJointPreview_ Successful Response
     * @throws ApiError
     */
    public static canvasJointPreview({
        canvasId,
        cardId,
        requestBody,
        projectId = '',
    }: {
        canvasId: string,
        cardId: string,
        requestBody: CanvasJointRequest,
        projectId?: string,
    }): CancelablePromise<ApiResponse_CanvasJointPreview_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/generation-canvases/{canvas_id}/checks/{card_id}/joint/preview',
            path: {
                'canvas_id': canvasId,
                'card_id': cardId,
            },
            query: {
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
     * Canvas Joint Run
     * 按确认的联合范围受理独立报告。
     * @returns ApiResponse_CanvasCheckReportRead_ Successful Response
     * @throws ApiError
     */
    public static canvasJointRun({
        canvasId,
        cardId,
        requestBody,
        projectId = '',
    }: {
        canvasId: string,
        cardId: string,
        requestBody: CanvasJointRun,
        projectId?: string,
    }): CancelablePromise<ApiResponse_CanvasCheckReportRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/generation-canvases/{canvas_id}/checks/{card_id}/joint/runs',
            path: {
                'canvas_id': canvasId,
                'card_id': cardId,
            },
            query: {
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
     * Canvas Content Check Preview
     * 核对本卡直连内容、适用要求和预计调用。
     * @returns ApiResponse_CanvasContentCheckPreview_ Successful Response
     * @throws ApiError
     */
    public static canvasContentCheckPreview({
        canvasId,
        cardId,
        targetCardId,
        checkModelId,
        quality,
        projectId = '',
    }: {
        canvasId: string,
        cardId: string,
        targetCardId: string,
        checkModelId?: (string | null),
        quality?: ('artifacts' | 'continuity' | 'motion' | 'consistency' | null),
        projectId?: string,
    }): CancelablePromise<ApiResponse_CanvasContentCheckPreview_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/generation-canvases/{canvas_id}/checks/{card_id}/contents/{target_card_id}',
            path: {
                'canvas_id': canvasId,
                'card_id': cardId,
                'target_card_id': targetCardId,
            },
            query: {
                'check_model_id': checkModelId,
                'quality': quality,
                'project_id': projectId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Canvas Content Check Run
     * 按已确认的内容快照受理验收。
     * @returns ApiResponse_CanvasCheckReportRead_ Successful Response
     * @throws ApiError
     */
    public static canvasContentCheckRun({
        canvasId,
        cardId,
        targetCardId,
        requestBody,
        projectId = '',
    }: {
        canvasId: string,
        cardId: string,
        targetCardId: string,
        requestBody: CanvasPostCheckRequest,
        projectId?: string,
    }): CancelablePromise<ApiResponse_CanvasCheckReportRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/generation-canvases/{canvas_id}/checks/{card_id}/contents/{target_card_id}/runs',
            path: {
                'canvas_id': canvasId,
                'card_id': cardId,
                'target_card_id': targetCardId,
            },
            query: {
                'project_id': projectId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                409: `Conflict`,
                422: `Unprocessable Entity`,
            },
        });
    }
    /**
     * Canvas Check Products
     * List retained text outputs for the saved observation target.
     * @returns ApiResponse_list_CanvasCheckProduct__ Successful Response
     * @throws ApiError
     */
    public static canvasCheckProducts({
        canvasId,
        cardId,
        projectId = '',
    }: {
        canvasId: string,
        cardId: string,
        projectId?: string,
    }): CancelablePromise<ApiResponse_list_CanvasCheckProduct__> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/generation-canvases/{canvas_id}/checks/{card_id}/products',
            path: {
                'canvas_id': canvasId,
                'card_id': cardId,
            },
            query: {
                'project_id': projectId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Canvas Post Check Preview
     * Show one pinned product, original basis and estimated model calls.
     * @returns ApiResponse_CanvasPostCheckPreview_ Successful Response
     * @throws ApiError
     */
    public static canvasPostCheckPreview({
        canvasId,
        cardId,
        runId,
        nodeId,
        position,
        checkModelId,
        quality,
        projectId = '',
    }: {
        canvasId: string,
        cardId: string,
        runId: string,
        nodeId: string,
        position: number,
        checkModelId?: (string | null),
        quality?: ('artifacts' | 'continuity' | 'motion' | 'consistency' | null),
        projectId?: string,
    }): CancelablePromise<ApiResponse_CanvasPostCheckPreview_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/generation-canvases/{canvas_id}/checks/{card_id}/products/{run_id}/{node_id}/{position}',
            path: {
                'canvas_id': canvasId,
                'card_id': cardId,
                'run_id': runId,
                'node_id': nodeId,
                'position': position,
            },
            query: {
                'check_model_id': checkModelId,
                'quality': quality,
                'project_id': projectId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Canvas Post Check Run
     * Admit an explicit historical product inspection.
     * @returns ApiResponse_CanvasCheckReportRead_ Successful Response
     * @throws ApiError
     */
    public static canvasPostCheckRun({
        canvasId,
        cardId,
        runId,
        nodeId,
        position,
        requestBody,
        projectId = '',
    }: {
        canvasId: string,
        cardId: string,
        runId: string,
        nodeId: string,
        position: number,
        requestBody: CanvasPostCheckRequest,
        projectId?: string,
    }): CancelablePromise<ApiResponse_CanvasCheckReportRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/generation-canvases/{canvas_id}/checks/{card_id}/products/{run_id}/{node_id}/{position}/runs',
            path: {
                'canvas_id': canvasId,
                'card_id': cardId,
                'run_id': runId,
                'node_id': nodeId,
                'position': position,
            },
            query: {
                'project_id': projectId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                409: `Conflict`,
                422: `Unprocessable Entity`,
            },
        });
    }
    /**
     * Cancel Canvas Check
     * 请求停止该报告尚未完成的检查任务，并返回当前执行事实。
     * @returns ApiResponse_CanvasCheckReportRead_ Successful Response
     * @throws ApiError
     */
    public static canvasCheckCancel({
        canvasId,
        cardId,
        reportId,
        projectId = '',
    }: {
        canvasId: string,
        cardId: string,
        reportId: string,
        projectId?: string,
    }): CancelablePromise<ApiResponse_CanvasCheckReportRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/generation-canvases/{canvas_id}/checks/{card_id}/reports/{report_id}/cancel',
            path: {
                'canvas_id': canvasId,
                'card_id': cardId,
                'report_id': reportId,
            },
            query: {
                'project_id': projectId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Get Archived Canvas Check Reports
     * 读取当前画布中已删除入口留下的原报告。
     * @returns ApiResponse_list_CanvasCheckReportRead__ Successful Response
     * @throws ApiError
     */
    public static canvasCheckArchivedReports({
        canvasId,
        projectId = '',
    }: {
        canvasId: string,
        projectId?: string,
    }): CancelablePromise<ApiResponse_list_CanvasCheckReportRead__> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/generation-canvases/{canvas_id}/check-reports/archived',
            path: {
                'canvas_id': canvasId,
            },
            query: {
                'project_id': projectId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Canvas Repair Review
     * 将新产物独立复验关联到原问题和已写入的建议。
     * @returns ApiResponse_CanvasCheckReportRead_ Successful Response
     * @throws ApiError
     */
    public static canvasRepairReview({
        canvasId,
        cardId,
        reportId,
        repairId,
        requestBody,
        projectId = '',
    }: {
        canvasId: string,
        cardId: string,
        reportId: string,
        repairId: string,
        requestBody: CanvasRepairReview,
        projectId?: string,
    }): CancelablePromise<ApiResponse_CanvasCheckReportRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/generation-canvases/{canvas_id}/checks/{card_id}/reports/{report_id}/repairs/{repair_id}/review',
            path: {
                'canvas_id': canvasId,
                'card_id': cardId,
                'report_id': reportId,
                'repair_id': repairId,
            },
            query: {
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
     * Run Selection
     * 一次确认显式就绪范围，不等待任务完成。
     * @returns ApiResponse_list_CanvasSelectionResult__ Successful Response
     * @throws ApiError
     */
    public static canvasRunSelection({
        canvasId,
        requestBody,
        projectId = '',
    }: {
        canvasId: string,
        requestBody: Array<CanvasSelectionItem>,
        projectId?: string,
    }): CancelablePromise<ApiResponse_list_CanvasSelectionResult__> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/generation-canvases/{canvas_id}/run-selection',
            path: {
                'canvas_id': canvasId,
            },
            query: {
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

/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { Abandonment } from '../models/Abandonment';
import type { ApiResponse_Abandonment_ } from '../models/ApiResponse_Abandonment_';
import type { ApiResponse_CanvasRead_ } from '../models/ApiResponse_CanvasRead_';
import type { ApiResponse_ChapterCanvasBasis_ } from '../models/ApiResponse_ChapterCanvasBasis_';
import type { ApiResponse_ChapterRead_ } from '../models/ApiResponse_ChapterRead_';
import type { ApiResponse_ChapterRecord_ } from '../models/ApiResponse_ChapterRecord_';
import type { ApiResponse_CrossSceneOverview_ } from '../models/ApiResponse_CrossSceneOverview_';
import type { ApiResponse_DeletionPreview_ } from '../models/ApiResponse_DeletionPreview_';
import type { ApiResponse_DeliveryUndoReceipt_ } from '../models/ApiResponse_DeliveryUndoReceipt_';
import type { ApiResponse_DesignUpdateReceipt_ } from '../models/ApiResponse_DesignUpdateReceipt_';
import type { ApiResponse_dict_ } from '../models/ApiResponse_dict_';
import type { ApiResponse_dict_str__DynamicExpansion__ } from '../models/ApiResponse_dict_str__DynamicExpansion__';
import type { ApiResponse_dict_str__str__ } from '../models/ApiResponse_dict_str__str__';
import type { ApiResponse_DraftAnalysis_ } from '../models/ApiResponse_DraftAnalysis_';
import type { ApiResponse_DraftRead_ } from '../models/ApiResponse_DraftRead_';
import type { ApiResponse_DynamicUpdateReceipt_ } from '../models/ApiResponse_DynamicUpdateReceipt_';
import type { ApiResponse_EditorAccess_ } from '../models/ApiResponse_EditorAccess_';
import type { ApiResponse_ExtractionPreview_ } from '../models/ApiResponse_ExtractionPreview_';
import type { ApiResponse_FactUse_ } from '../models/ApiResponse_FactUse_';
import type { ApiResponse_FirstDeliveryReceipt_ } from '../models/ApiResponse_FirstDeliveryReceipt_';
import type { ApiResponse_IdentityImpact_ } from '../models/ApiResponse_IdentityImpact_';
import type { ApiResponse_list_BatchChapter__ } from '../models/ApiResponse_list_BatchChapter__';
import type { ApiResponse_list_ChapterImpact__ } from '../models/ApiResponse_list_ChapterImpact__';
import type { ApiResponse_list_ChapterRecord__ } from '../models/ApiResponse_list_ChapterRecord__';
import type { ApiResponse_list_DependentProposal__ } from '../models/ApiResponse_list_DependentProposal__';
import type { ApiResponse_list_IdentityProposal__ } from '../models/ApiResponse_list_IdentityProposal__';
import type { ApiResponse_list_PlanExchange__ } from '../models/ApiResponse_list_PlanExchange__';
import type { ApiResponse_list_PlanSummary__ } from '../models/ApiResponse_list_PlanSummary__';
import type { ApiResponse_list_ProductionObject__ } from '../models/ApiResponse_list_ProductionObject__';
import type { ApiResponse_list_ProjectDifference__ } from '../models/ApiResponse_list_ProjectDifference__';
import type { ApiResponse_list_StoryboardDraftSummary__ } from '../models/ApiResponse_list_StoryboardDraftSummary__';
import type { ApiResponse_NoneType_ } from '../models/ApiResponse_NoneType_';
import type { ApiResponse_ObjectOptions_ } from '../models/ApiResponse_ObjectOptions_';
import type { ApiResponse_PaginatedData_ChapterCanvasSummary__ } from '../models/ApiResponse_PaginatedData_ChapterCanvasSummary__';
import type { ApiResponse_PaginatedData_ChapterRead__ } from '../models/ApiResponse_PaginatedData_ChapterRead__';
import type { ApiResponse_PaginatedData_OutlineMatch__ } from '../models/ApiResponse_PaginatedData_OutlineMatch__';
import type { ApiResponse_PlanDiscardPreview_ } from '../models/ApiResponse_PlanDiscardPreview_';
import type { ApiResponse_PlanEditorRead_ } from '../models/ApiResponse_PlanEditorRead_';
import type { ApiResponse_PlanExchange_ } from '../models/ApiResponse_PlanExchange_';
import type { ApiResponse_PlanRead_ } from '../models/ApiResponse_PlanRead_';
import type { ApiResponse_PlanSyncResult_ } from '../models/ApiResponse_PlanSyncResult_';
import type { ApiResponse_PromptFillReceipt_ } from '../models/ApiResponse_PromptFillReceipt_';
import type { ApiResponse_PromptFillReview_ } from '../models/ApiResponse_PromptFillReview_';
import type { ApiResponse_PromptReplaceReceipt_ } from '../models/ApiResponse_PromptReplaceReceipt_';
import type { ApiResponse_ShotWithdrawal_ } from '../models/ApiResponse_ShotWithdrawal_';
import type { ApiResponse_str_ } from '../models/ApiResponse_str_';
import type { ApiResponse_SyncPreview_ } from '../models/ApiResponse_SyncPreview_';
import type { ApiResponse_SyncReceipt_ } from '../models/ApiResponse_SyncReceipt_';
import type { ApiResponse_TaskCreatedRead_ } from '../models/ApiResponse_TaskCreatedRead_';
import type { ApiResponse_TemporaryInputs_ } from '../models/ApiResponse_TemporaryInputs_';
import type { ApiResponse_Union_CanvasSaved__NoneType__ } from '../models/ApiResponse_Union_CanvasSaved__NoneType__';
import type { ApiResponse_Union_ChapterRead__NoneType__ } from '../models/ApiResponse_Union_ChapterRead__NoneType__';
import type { ApiResponse_Union_DesignUpdateReceipt__DynamicUpdateReceipt__VideoConfigReceipt__PromptFillReceipt__PromptReplaceReceipt__ } from '../models/ApiResponse_Union_DesignUpdateReceipt__DynamicUpdateReceipt__VideoConfigReceipt__PromptFillReceipt__PromptReplaceReceipt__';
import type { ApiResponse_Union_DivisionAnalysis__NoneType__ } from '../models/ApiResponse_Union_DivisionAnalysis__NoneType__';
import type { ApiResponse_Union_str__NoneType__ } from '../models/ApiResponse_Union_str__NoneType__';
import type { ApiResponse_UpdateReceipt_ } from '../models/ApiResponse_UpdateReceipt_';
import type { ApiResponse_VideoConfigReceipt_ } from '../models/ApiResponse_VideoConfigReceipt_';
import type { ApiResponse_VideoConfigReview_ } from '../models/ApiResponse_VideoConfigReview_';
import type { BatchControl } from '../models/BatchControl';
import type { BatchRequest } from '../models/BatchRequest';
import type { BatchRetry } from '../models/BatchRetry';
import type { BatchVideoModel } from '../models/BatchVideoModel';
import type { CandidateRevision } from '../models/CandidateRevision';
import type { CandidateSave } from '../models/CandidateSave';
import type { CanvasRename } from '../models/CanvasRename';
import type { ChapterCreate } from '../models/ChapterCreate';
import type { ChapterSave } from '../models/ChapterSave';
import type { ChapterUpdate } from '../models/ChapterUpdate';
import type { CreateIdentity } from '../models/CreateIdentity';
import type { CrossSceneAdoption } from '../models/CrossSceneAdoption';
import type { DeletionChoice } from '../models/DeletionChoice';
import type { DeliveryRequest } from '../models/DeliveryRequest';
import type { DesignUpdateRequest } from '../models/DesignUpdateRequest';
import type { DirectionRequest } from '../models/DirectionRequest';
import type { DivisionEdit } from '../models/DivisionEdit';
import type { DraftAnalysisRequest } from '../models/DraftAnalysisRequest';
import type { DuplicateChoice } from '../models/DuplicateChoice';
import type { DynamicUpdateRequest } from '../models/DynamicUpdateRequest';
import type { EditorCommand } from '../models/EditorCommand';
import type { ExplanationSync } from '../models/ExplanationSync';
import type { ExtractionSelection } from '../models/ExtractionSelection';
import type { FirstDeliveryRequest } from '../models/FirstDeliveryRequest';
import type { GenerationRequest } from '../models/GenerationRequest';
import type { IdentityGroup } from '../models/IdentityGroup';
import type { ObjectBatch } from '../models/ObjectBatch';
import type { OrganizationRequest } from '../models/OrganizationRequest';
import type { PlanCopy } from '../models/PlanCopy';
import type { PlanDiscussion } from '../models/PlanDiscussion';
import type { PlanEditorRequest } from '../models/PlanEditorRequest';
import type { PlanSave } from '../models/PlanSave';
import type { PlanSync } from '../models/PlanSync';
import type { ProjectUpdates } from '../models/ProjectUpdates';
import type { PromptFillRequest } from '../models/PromptFillRequest';
import type { PromptReplaceRequest } from '../models/PromptReplaceRequest';
import type { SceneContextEdit } from '../models/SceneContextEdit';
import type { SourceAnalysisRequest } from '../models/SourceAnalysisRequest';
import type { StopGeneration } from '../models/StopGeneration';
import type { StoryboardAnswer } from '../models/StoryboardAnswer';
import type { StoryNameEdit } from '../models/StoryNameEdit';
import type { SuggestionChoice } from '../models/SuggestionChoice';
import type { SyncRequest } from '../models/SyncRequest';
import type { TaskRetryRequest } from '../models/TaskRetryRequest';
import type { TemporarySave } from '../models/TemporarySave';
import type { UndoOrganization } from '../models/UndoOrganization';
import type { VideoConfigRequest } from '../models/VideoConfigRequest';
import type { WithdrawShotRequest } from '../models/WithdrawShotRequest';
import type { CancelablePromise } from '../core/CancelablePromise';
import { OpenAPI } from '../core/OpenAPI';
import { request as __request } from '../core/request';
export class StudioChaptersService {
    /**
     * Retry Chapter Simplification Task
     * 沿用原先受理的章节精简输入创建新任务。
     *
     * 409 task_retry_basis_unavailable 表示原执行依据不可用，请核对当前原文后另行发起。
     * 409 dispatch_pending 表示仍有外发未核实，请先查询原任务并等待确认，避免重复计费。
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
                409: `重试条件不满足。原执行依据缺失或外发尚未核实时，请勿重复提交。`,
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
        firstIndex,
        lastIndex,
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
         * 起始章，含本章
         */
        firstIndex?: (number | null),
        /**
         * 结束章，含本章
         */
        lastIndex?: (number | null),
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
                'first_index': firstIndex,
                'last_index': lastIndex,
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
     * Check Chapter Creation
     * 核实建章资格，返回区分同号项目的本机暂存范围。该标识不授予写入权限。
     * @returns ApiResponse_Union_str__NoneType__ Successful Response
     * @throws ApiError
     */
    public static checkChapterCreation({
        projectId,
    }: {
        projectId: string,
    }): CancelablePromise<ApiResponse_Union_str__NoneType__> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/chapters/drafts/creation-access',
            query: {
                'project_id': projectId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * New Identity Preview
     * 预演新章节草稿，不创建章节。
     * @returns ApiResponse_IdentityImpact_ Successful Response
     * @throws ApiError
     */
    public static newChapterIdentityPreview({
        requestBody,
    }: {
        requestBody: ChapterCreate,
    }): CancelablePromise<ApiResponse_IdentityImpact_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters/identity-preview',
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Chapter Save Receipt
     * 查询原提交结果，未提交时返回空值。
     * @returns ApiResponse_Union_ChapterRead__NoneType__ Successful Response
     * @throws ApiError
     */
    public static chapterSaveReceipt({
        chapterId,
        requestId,
    }: {
        chapterId: string,
        requestId: string,
    }): CancelablePromise<ApiResponse_Union_ChapterRead__NoneType__> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/chapters/{chapter_id}/receipts/{request_id}',
            path: {
                'chapter_id': chapterId,
                'request_id': requestId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Project Suggestions
     * 集中核对各章的正式项目建议。
     * @returns ApiResponse_list_ProjectDifference__ Successful Response
     * @throws ApiError
     */
    public static projectSuggestions({
        projectId,
    }: {
        projectId: string,
    }): CancelablePromise<ApiResponse_list_ProjectDifference__> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/chapters/project-suggestions',
            query: {
                'project_id': projectId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Decide Suggestion
     * 处理当前正式建议，仅在主动采用时写入项目事实。
     * @returns ApiResponse_NoneType_ Successful Response
     * @throws ApiError
     */
    public static decideSuggestion({
        chapterId,
        projectId,
        requestBody,
    }: {
        chapterId: string,
        projectId: string,
        requestBody: SuggestionChoice,
    }): CancelablePromise<ApiResponse_NoneType_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters/{chapter_id}/suggestion-decisions',
            path: {
                'chapter_id': chapterId,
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
     * Identity Proposals
     * 读取尚未关联的正式章内身份。
     * @returns ApiResponse_list_IdentityProposal__ Successful Response
     * @throws ApiError
     */
    public static identityProposals({
        chapterId,
    }: {
        chapterId: string,
    }): CancelablePromise<ApiResponse_list_IdentityProposal__> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/chapters/{chapter_id}/identity-proposals',
            path: {
                'chapter_id': chapterId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Create Project Identity
     * 主动选择正式章稿中的一人及其属性，新建并关联。
     * @returns ApiResponse_str_ Successful Response
     * @throws ApiError
     */
    public static createProjectIdentity({
        chapterId,
        projectId,
        requestBody,
    }: {
        chapterId: string,
        projectId: string,
        requestBody: CreateIdentity,
    }): CancelablePromise<ApiResponse_str_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters/{chapter_id}/identity-proposals',
            path: {
                'chapter_id': chapterId,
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
     * Identity Dependencies
     * 读取新身份可一并确认的角色与关系。
     * @returns ApiResponse_list_DependentProposal__ Successful Response
     * @throws ApiError
     */
    public static identityDependencies({
        chapterId,
    }: {
        chapterId: string,
    }): CancelablePromise<ApiResponse_list_DependentProposal__> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/chapters/{chapter_id}/identity-group',
            path: {
                'chapter_id': chapterId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Create Identity Group
     * 同一事务中确认所选身份、角色与关系。
     * @returns ApiResponse_dict_str__str__ Successful Response
     * @throws ApiError
     */
    public static createIdentityGroup({
        chapterId,
        projectId,
        requestBody,
    }: {
        chapterId: string,
        projectId: string,
        requestBody: IdentityGroup,
    }): CancelablePromise<ApiResponse_dict_str__str__> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters/{chapter_id}/identity-group',
            path: {
                'chapter_id': chapterId,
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
     * Publish Chapter Updates
     * 按请求识别原提交，分别确认独立项与依赖组。
     * @returns ApiResponse_UpdateReceipt_ Successful Response
     * @throws ApiError
     */
    public static publishChapterUpdates({
        chapterId,
        projectId,
        requestBody,
    }: {
        chapterId: string,
        projectId: string,
        requestBody: ProjectUpdates,
    }): CancelablePromise<ApiResponse_UpdateReceipt_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters/{chapter_id}/project-updates',
            path: {
                'chapter_id': chapterId,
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
     * Chapter Update Receipt
     * 核实原提交及当前章史，不再次执行更新。
     * @returns ApiResponse_UpdateReceipt_ Successful Response
     * @throws ApiError
     */
    public static chapterUpdateReceipt({
        chapterId,
        requestId,
        projectId,
    }: {
        chapterId: string,
        requestId: string,
        projectId: string,
    }): CancelablePromise<ApiResponse_UpdateReceipt_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/chapters/{chapter_id}/project-updates/{request_id}',
            path: {
                'chapter_id': chapterId,
                'request_id': requestId,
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
     * Chapter Project Differences
     * 查阅已保存章节与当前项目资料的差异。
     * @returns ApiResponse_list_ProjectDifference__ Successful Response
     * @throws ApiError
     */
    public static chapterProjectDifferences({
        chapterId,
    }: {
        chapterId: string,
    }): CancelablePromise<ApiResponse_list_ProjectDifference__> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/chapters/{chapter_id}/project-differences',
            path: {
                'chapter_id': chapterId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Chapter Draft Differences
     * 用编辑稿试算项目差异，正式提交仍按保存成功的具体版本核对。
     * @returns ApiResponse_list_ProjectDifference__ Successful Response
     * @throws ApiError
     */
    public static chapterDraftDifferences({
        chapterId,
        requestBody,
    }: {
        chapterId: string,
        requestBody: ChapterUpdate,
    }): CancelablePromise<ApiResponse_list_ProjectDifference__> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters/{chapter_id}/draft-differences',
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
     * Project Chapter Impacts
     * 核对当前项目变化影响的正式章内判断，不启动更新。
     * @returns ApiResponse_list_ChapterImpact__ Successful Response
     * @throws ApiError
     */
    public static projectChapterImpacts({
        projectId,
    }: {
        projectId: string,
    }): CancelablePromise<ApiResponse_list_ChapterImpact__> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/chapters/project-impacts',
            query: {
                'project_id': projectId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Start Chapter Batch
     * 核对范围后一次受理本批任务。
     * @returns ApiResponse_list_BatchChapter__ Successful Response
     * @throws ApiError
     */
    public static startChapterBatch({
        projectId,
        requestBody,
    }: {
        projectId: string,
        requestBody: BatchRequest,
    }): CancelablePromise<ApiResponse_list_BatchChapter__> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters/analysis-batches',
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
     * Read Chapter Batches
     * 重开本人的多章核对进度。
     * @returns ApiResponse_list_BatchChapter__ Successful Response
     * @throws ApiError
     */
    public static readChapterBatches({
        projectId,
    }: {
        projectId: string,
    }): CancelablePromise<ApiResponse_list_BatchChapter__> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/chapters/analysis-batches',
            query: {
                'project_id': projectId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Control Chapter Batch
     * 停止或继续指定批次的全部或部分章节。
     * @returns ApiResponse_list_BatchChapter__ Successful Response
     * @throws ApiError
     */
    public static controlChapterBatch({
        projectId,
        requestBody,
    }: {
        projectId: string,
        requestBody: BatchControl,
    }): CancelablePromise<ApiResponse_list_BatchChapter__> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters/analysis-batches/control',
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
     * Retry Chapter Batch
     * 仅重试所选失败章仍未完成的核对。
     * @returns ApiResponse_list_BatchChapter__ Successful Response
     * @throws ApiError
     */
    public static retryChapterBatch({
        projectId,
        requestBody,
    }: {
        projectId: string,
        requestBody: BatchRetry,
    }): CancelablePromise<ApiResponse_list_BatchChapter__> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters/analysis-batches/retry',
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
     * Identity Outline Chapters
     * 按当前项目身份读取正式大纲中直接引用该身份的剧情。
     * @returns ApiResponse_PaginatedData_OutlineMatch__ Successful Response
     * @throws ApiError
     */
    public static identityOutlineChapters({
        projectId,
        identityId,
        firstIndex,
        lastIndex,
        q,
        page = 1,
        pageSize = 10,
    }: {
        projectId: string,
        identityId: string,
        firstIndex?: (number | null),
        lastIndex?: (number | null),
        /**
         * 章节标题或摘要
         */
        q?: (string | null),
        page?: number,
        pageSize?: number,
    }): CancelablePromise<ApiResponse_PaginatedData_OutlineMatch__> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/chapters/identity-outline',
            query: {
                'project_id': projectId,
                'identity_id': identityId,
                'first_index': firstIndex,
                'last_index': lastIndex,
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
     * Chapter Outline Changes
     * 从项目大纲追查最新正式保存的事件与变化依据。
     * @returns ApiResponse_dict_ Successful Response
     * @throws ApiError
     */
    public static chapterOutlineChanges({
        chapterId,
        projectId,
    }: {
        chapterId: string,
        projectId: string,
    }): CancelablePromise<ApiResponse_dict_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/chapters/{chapter_id}/outline-changes',
            path: {
                'chapter_id': chapterId,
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
     * Saved Chapter Source
     * 按项目章序和事件序号（均从一开始）查证最新正式保存的一项行动。
     * @returns ApiResponse_FactUse_ Successful Response
     * @throws ApiError
     */
    public static savedChapterSource({
        projectId,
        chapterIndex,
        event,
    }: {
        projectId: string,
        chapterIndex: number,
        event: number,
    }): CancelablePromise<ApiResponse_FactUse_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/chapters/saved-source',
            query: {
                'project_id': projectId,
                'chapter_index': chapterIndex,
                'event': event,
            },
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
        requestBody: ChapterSave,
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
    /**
     * Chapter Fact Use
     * 按所选版本内的事件下标读取依据。知情还须指定该版章内人物身份。
     * @returns ApiResponse_FactUse_ Successful Response
     * @throws ApiError
     */
    public static chapterFactUse({
        chapterId,
        use,
        purpose,
        event,
        person,
    }: {
        chapterId: string,
        use: 'current' | 'saved',
        purpose: 'action' | 'return' | 'knowledge',
        event: number,
        person?: (string | null),
    }): CancelablePromise<ApiResponse_FactUse_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/chapters/{chapter_id}/fact-use',
            path: {
                'chapter_id': chapterId,
            },
            query: {
                'use': use,
                'purpose': purpose,
                'event': event,
                'person': person,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Chapter History
     * 按正式保存时间倒序查看章节只读记录。
     * @returns ApiResponse_list_ChapterRecord__ Successful Response
     * @throws ApiError
     */
    public static chapterHistory({
        chapterId,
    }: {
        chapterId: string,
    }): CancelablePromise<ApiResponse_list_ChapterRecord__> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/chapters/{chapter_id}/history',
            path: {
                'chapter_id': chapterId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Chapter History Draft
     * 重新核实整条恢复的资格，只返回本章记录，不授权后续保存或执行。
     * @returns ApiResponse_ChapterRecord_ Successful Response
     * @throws ApiError
     */
    public static chapterHistoryDraft({
        chapterId,
        recordId,
        projectId,
    }: {
        chapterId: string,
        recordId: number,
        projectId: string,
    }): CancelablePromise<ApiResponse_ChapterRecord_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/chapters/{chapter_id}/history/{record_id}/draft',
            path: {
                'chapter_id': chapterId,
                'record_id': recordId,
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
     * Identity Preview
     * 仅在章节副本上预览改稿影响。指定身份调整时同时返回确认依据。
     * @returns ApiResponse_IdentityImpact_ Successful Response
     * @throws ApiError
     */
    public static chapterIdentityPreview({
        chapterId,
        requestBody,
    }: {
        chapterId: string,
        requestBody: ChapterUpdate,
    }): CancelablePromise<ApiResponse_IdentityImpact_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters/{chapter_id}/identity-preview',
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
     * Chapter Source Preview
     * 只预览本次正式修改将失去最后支持的事实。
     * @returns ApiResponse_DeletionPreview_ Successful Response
     * @throws ApiError
     */
    public static chapterSourcePreview({
        chapterId,
        requestBody,
    }: {
        chapterId: string,
        requestBody: ChapterUpdate,
    }): CancelablePromise<ApiResponse_DeletionPreview_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters/{chapter_id}/source-preview',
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
     * Chapter Deletion Preview
     * 核对本章删除将影响的项目依据。
     * @returns ApiResponse_DeletionPreview_ Successful Response
     * @throws ApiError
     */
    public static chapterDeletionPreview({
        chapterId,
    }: {
        chapterId: string,
    }): CancelablePromise<ApiResponse_DeletionPreview_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/chapters/{chapter_id}/deletion-preview',
            path: {
                'chapter_id': chapterId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Confirm Chapter Deletion
     * 按当前预览确认删除，独立设定与其余出处撤回共同生效。
     * @returns ApiResponse_NoneType_ Successful Response
     * @throws ApiError
     */
    public static confirmChapterDeletion({
        chapterId,
        requestBody,
    }: {
        chapterId: string,
        requestBody: DeletionChoice,
    }): CancelablePromise<ApiResponse_NoneType_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters/{chapter_id}/deletion',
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
     * Latest Canvas Basis
     * 只读核对当前章节可用于新画布的依据。
     * @returns ApiResponse_ChapterCanvasBasis_ Successful Response
     * @throws ApiError
     */
    public static chapterCanvasBasis({
        chapterId,
        storyboard,
    }: {
        chapterId: string,
        storyboard: boolean,
    }): CancelablePromise<ApiResponse_ChapterCanvasBasis_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/chapters/{chapter_id}/canvas-basis',
            path: {
                'chapter_id': chapterId,
            },
            query: {
                'storyboard': storyboard,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Direct Create Canvas
     * 直接创建章节画布，允许原文为空，重复请求返回同一画布。
     * @returns ApiResponse_CanvasRead_ Successful Response
     * @throws ApiError
     */
    public static chapterCanvasCreate({
        chapterId,
        projectId,
        requestId,
    }: {
        chapterId: string,
        projectId: string,
        requestId: string,
    }): CancelablePromise<ApiResponse_CanvasRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters/{chapter_id}/canvases',
            path: {
                'chapter_id': chapterId,
            },
            query: {
                'project_id': projectId,
                'request_id': requestId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * List Chapter Canvases
     * 按名称过滤本章正式画布，每页十张。支持按返回画布身份定位。
     * @returns ApiResponse_PaginatedData_ChapterCanvasSummary__ Successful Response
     * @throws ApiError
     */
    public static chapterCanvasList({
        chapterId,
        projectId,
        page = 1,
        focus,
        q,
    }: {
        chapterId: string,
        projectId: string,
        page?: number,
        focus?: (string | null),
        q?: (string | null),
    }): CancelablePromise<ApiResponse_PaginatedData_ChapterCanvasSummary__> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/chapters/{chapter_id}/canvases',
            path: {
                'chapter_id': chapterId,
            },
            query: {
                'project_id': projectId,
                'page': page,
                'focus': focus,
                'q': q,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Rename Chapter Canvas
     * 按列表中所见修订重命名已交付画布。
     * @returns ApiResponse_NoneType_ Successful Response
     * @throws ApiError
     */
    public static chapterCanvasRename({
        chapterId,
        canvasId,
        projectId,
        requestBody,
    }: {
        chapterId: string,
        canvasId: string,
        projectId: string,
        requestBody: CanvasRename,
    }): CancelablePromise<ApiResponse_NoneType_> {
        return __request(OpenAPI, {
            method: 'PATCH',
            url: '/api/v1/studio/chapters/{chapter_id}/canvases/{canvas_id}/name',
            path: {
                'chapter_id': chapterId,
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
     * Delete Chapter Canvas
     * 删除当前章节的正式画布，复用修订和占用保护。
     * @returns ApiResponse_NoneType_ Successful Response
     * @throws ApiError
     */
    public static chapterCanvasDelete({
        chapterId,
        canvasId,
        projectId,
        expectedRevision,
    }: {
        chapterId: string,
        canvasId: string,
        projectId: string,
        expectedRevision: number,
    }): CancelablePromise<ApiResponse_NoneType_> {
        return __request(OpenAPI, {
            method: 'DELETE',
            url: '/api/v1/studio/chapters/{chapter_id}/canvases/{canvas_id}',
            path: {
                'chapter_id': chapterId,
                'canvas_id': canvasId,
            },
            query: {
                'project_id': projectId,
                'expected_revision': expectedRevision,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Storyboard Editor
     * 核对窗口可只读。打开、接管和释放均改变编辑状态。
     * @returns ApiResponse_EditorAccess_ Successful Response
     * @throws ApiError
     */
    public static storyboardEditor({
        chapterId,
        draftId,
        projectId,
        xStoryboardWindow,
        requestBody,
    }: {
        chapterId: string,
        draftId: string,
        projectId: string,
        xStoryboardWindow: string,
        requestBody: EditorCommand,
    }): CancelablePromise<ApiResponse_EditorAccess_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters/{chapter_id}/storyboard-drafts/{draft_id}/editor',
            path: {
                'chapter_id': chapterId,
                'draft_id': draftId,
            },
            headers: {
                'x-storyboard-window': xStoryboardWindow,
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
     * Save Storyboard Candidate Edits
     * 仅暂存指定候选的核对选择与编辑，不提前采用。
     * @returns ApiResponse_DraftRead_ Successful Response
     * @throws ApiError
     */
    public static saveStoryboardCandidateEdits({
        chapterId,
        draftId,
        projectId,
        requestBody,
        xStoryboardWindow,
    }: {
        chapterId: string,
        draftId: string,
        projectId: string,
        requestBody: CandidateSave,
        xStoryboardWindow?: (string | null),
    }): CancelablePromise<ApiResponse_DraftRead_> {
        return __request(OpenAPI, {
            method: 'PUT',
            url: '/api/v1/studio/chapters/{chapter_id}/storyboard-drafts/{draft_id}/candidate-edits',
            path: {
                'chapter_id': chapterId,
                'draft_id': draftId,
            },
            headers: {
                'x-storyboard-window': xStoryboardWindow,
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
     * Save Storyboard Temporary Edits
     * 只保存未提交的意见和镜头描述。
     * @returns ApiResponse_TemporaryInputs_ Successful Response
     * @throws ApiError
     */
    public static saveStoryboardTemporaryEdits({
        chapterId,
        draftId,
        projectId,
        requestBody,
        xStoryboardWindow,
    }: {
        chapterId: string,
        draftId: string,
        projectId: string,
        requestBody: TemporarySave,
        xStoryboardWindow?: (string | null),
    }): CancelablePromise<ApiResponse_TemporaryInputs_> {
        return __request(OpenAPI, {
            method: 'PUT',
            url: '/api/v1/studio/chapters/{chapter_id}/storyboard-drafts/{draft_id}/temporary-edits',
            path: {
                'chapter_id': chapterId,
                'draft_id': draftId,
            },
            headers: {
                'x-storyboard-window': xStoryboardWindow,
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
     * Storyboard Abandonment
     * 核对将要放弃的成果和在途任务。
     * @returns ApiResponse_Abandonment_ Successful Response
     * @throws ApiError
     */
    public static storyboardAbandonment({
        chapterId,
        draftId,
        projectId,
        xStoryboardWindow,
    }: {
        chapterId: string,
        draftId: string,
        projectId: string,
        xStoryboardWindow?: (string | null),
    }): CancelablePromise<ApiResponse_Abandonment_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/chapters/{chapter_id}/storyboard-drafts/{draft_id}/abandonment',
            path: {
                'chapter_id': chapterId,
                'draft_id': draftId,
            },
            headers: {
                'x-storyboard-window': xStoryboardWindow,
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
     * Abandon Storyboard
     * 放弃创建并取消本草稿后续任务。
     * @returns ApiResponse_NoneType_ Successful Response
     * @throws ApiError
     */
    public static abandonStoryboard({
        chapterId,
        draftId,
        projectId,
        requestBody,
        xStoryboardWindow,
    }: {
        chapterId: string,
        draftId: string,
        projectId: string,
        requestBody: Abandonment,
        xStoryboardWindow?: (string | null),
    }): CancelablePromise<ApiResponse_NoneType_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters/{chapter_id}/storyboard-drafts/{draft_id}/abandonment',
            path: {
                'chapter_id': chapterId,
                'draft_id': draftId,
            },
            headers: {
                'x-storyboard-window': xStoryboardWindow,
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
     * Rename Storyboard Draft
     * 在列表重命名本次未交付方案。
     * @returns ApiResponse_NoneType_ Successful Response
     * @throws ApiError
     */
    public static storyboardDraftRename({
        chapterId,
        draftId,
        projectId,
        requestBody,
        xStoryboardWindow,
    }: {
        chapterId: string,
        draftId: string,
        projectId: string,
        requestBody: CanvasRename,
        xStoryboardWindow?: (string | null),
    }): CancelablePromise<ApiResponse_NoneType_> {
        return __request(OpenAPI, {
            method: 'PATCH',
            url: '/api/v1/studio/chapters/{chapter_id}/storyboard-drafts/{draft_id}/name',
            path: {
                'chapter_id': chapterId,
                'draft_id': draftId,
            },
            headers: {
                'x-storyboard-window': xStoryboardWindow,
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
     * Sync Storyboard Understanding
     * 正文一致时按已核对的冲突决定采用最新正式理解。
     * @returns ApiResponse_SyncReceipt_ Successful Response
     * @throws ApiError
     */
    public static syncStoryboardUnderstanding({
        chapterId,
        draftId,
        projectId,
        requestBody,
        xStoryboardWindow,
    }: {
        chapterId: string,
        draftId: string,
        projectId: string,
        requestBody: SyncRequest,
        xStoryboardWindow?: (string | null),
    }): CancelablePromise<ApiResponse_SyncReceipt_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters/{chapter_id}/storyboard-drafts/{draft_id}/sync',
            path: {
                'chapter_id': chapterId,
                'draft_id': draftId,
            },
            headers: {
                'x-storyboard-window': xStoryboardWindow,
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
     * Storyboard Sync Preview
     * 预览本方案同步正式章节依据的影响。
     * @returns ApiResponse_SyncPreview_ Successful Response
     * @throws ApiError
     */
    public static storyboardSyncPreview({
        chapterId,
        draftId,
        projectId,
    }: {
        chapterId: string,
        draftId: string,
        projectId: string,
    }): CancelablePromise<ApiResponse_SyncPreview_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/chapters/{chapter_id}/storyboard-drafts/{draft_id}/sync-preview',
            path: {
                'chapter_id': chapterId,
                'draft_id': draftId,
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
     * Storyboard Draft
     * 读取同章指定的独立分镜草稿。
     * @returns ApiResponse_DraftRead_ Successful Response
     * @throws ApiError
     */
    public static storyboardDraft({
        chapterId,
        draftId,
        projectId,
    }: {
        chapterId: string,
        draftId: string,
        projectId: string,
    }): CancelablePromise<ApiResponse_DraftRead_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/chapters/{chapter_id}/storyboard-drafts/{draft_id}',
            path: {
                'chapter_id': chapterId,
                'draft_id': draftId,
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
     * Save Storyboard Division
     * 保存划分进度或确认本次划分。
     * @returns ApiResponse_DraftRead_ Successful Response
     * @throws ApiError
     */
    public static saveStoryboardDivision({
        chapterId,
        draftId,
        projectId,
        requestBody,
        xStoryboardWindow,
    }: {
        chapterId: string,
        draftId: string,
        projectId: string,
        requestBody: DivisionEdit,
        xStoryboardWindow?: (string | null),
    }): CancelablePromise<ApiResponse_DraftRead_> {
        return __request(OpenAPI, {
            method: 'PUT',
            url: '/api/v1/studio/chapters/{chapter_id}/storyboard-drafts/{draft_id}',
            path: {
                'chapter_id': chapterId,
                'draft_id': draftId,
            },
            headers: {
                'x-storyboard-window': xStoryboardWindow,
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
     * Revise Chapter Storyboard
     * 修订本次分镜候选，重新检查受影响的场次。
     * @returns ApiResponse_DraftRead_ Successful Response
     * @throws ApiError
     */
    public static reviseChapterStoryboard({
        chapterId,
        draftId,
        projectId,
        requestBody,
        xStoryboardWindow,
    }: {
        chapterId: string,
        draftId: string,
        projectId: string,
        requestBody: CandidateRevision,
        xStoryboardWindow?: (string | null),
    }): CancelablePromise<ApiResponse_DraftRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters/{chapter_id}/storyboard-drafts/{draft_id}/revise',
            path: {
                'chapter_id': chapterId,
                'draft_id': draftId,
            },
            headers: {
                'x-storyboard-window': xStoryboardWindow,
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
     * Stop Chapter Storyboard
     * 停止后续生成或请求取消单场任务。
     * @returns ApiResponse_DraftRead_ Successful Response
     * @throws ApiError
     */
    public static stopChapterStoryboard({
        chapterId,
        draftId,
        projectId,
        requestBody,
        xStoryboardWindow,
    }: {
        chapterId: string,
        draftId: string,
        projectId: string,
        requestBody: StopGeneration,
        xStoryboardWindow?: (string | null),
    }): CancelablePromise<ApiResponse_DraftRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters/{chapter_id}/storyboard-drafts/{draft_id}/stop',
            path: {
                'chapter_id': chapterId,
                'draft_id': draftId,
            },
            headers: {
                'x-storyboard-window': xStoryboardWindow,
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
     * Generate Chapter Storyboard
     * 为已确认的场次启动可恢复的分镜任务。
     * @returns ApiResponse_DraftRead_ Successful Response
     * @throws ApiError
     */
    public static generateChapterStoryboard({
        chapterId,
        draftId,
        projectId,
        requestBody,
        xStoryboardModel,
        xStoryboardWindow,
    }: {
        chapterId: string,
        draftId: string,
        projectId: string,
        requestBody: GenerationRequest,
        xStoryboardModel?: (string | null),
        xStoryboardWindow?: (string | null),
    }): CancelablePromise<ApiResponse_DraftRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters/{chapter_id}/storyboard-drafts/{draft_id}/generate',
            path: {
                'chapter_id': chapterId,
                'draft_id': draftId,
            },
            headers: {
                'x-storyboard-model': xStoryboardModel,
                'x-storyboard-window': xStoryboardWindow,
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
     * List Storyboard Drafts
     * 按项目和章节返回创建中条目。
     * @returns ApiResponse_list_StoryboardDraftSummary__ Successful Response
     * @throws ApiError
     */
    public static listStoryboardDrafts({
        chapterId,
        projectId,
    }: {
        chapterId: string,
        projectId: string,
    }): CancelablePromise<ApiResponse_list_StoryboardDraftSummary__> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/chapters/{chapter_id}/storyboard-drafts',
            path: {
                'chapter_id': chapterId,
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
     * Answer Chapter Storyboard
     * 答复当前场次问题并继续执行。
     * @returns ApiResponse_DraftRead_ Successful Response
     * @throws ApiError
     */
    public static answerChapterStoryboard({
        chapterId,
        draftId,
        taskId,
        projectId,
        requestBody,
        xStoryboardWindow,
    }: {
        chapterId: string,
        draftId: string,
        taskId: string,
        projectId: string,
        requestBody: StoryboardAnswer,
        xStoryboardWindow?: (string | null),
    }): CancelablePromise<ApiResponse_DraftRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters/{chapter_id}/storyboard-drafts/{draft_id}/tasks/{task_id}/answer',
            path: {
                'chapter_id': chapterId,
                'draft_id': draftId,
                'task_id': taskId,
            },
            headers: {
                'x-storyboard-window': xStoryboardWindow,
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
     * Confirm Storyboard Review
     * 确认当前场次警告。
     * @returns ApiResponse_DraftRead_ Successful Response
     * @throws ApiError
     */
    public static confirmStoryboardReview({
        chapterId,
        draftId,
        taskId,
        projectId,
        candidate,
        xStoryboardWindow,
    }: {
        chapterId: string,
        draftId: string,
        taskId: string,
        projectId: string,
        candidate: string,
        xStoryboardWindow?: (string | null),
    }): CancelablePromise<ApiResponse_DraftRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters/{chapter_id}/storyboard-drafts/{draft_id}/tasks/{task_id}/review',
            path: {
                'chapter_id': chapterId,
                'draft_id': draftId,
                'task_id': taskId,
            },
            headers: {
                'x-storyboard-window': xStoryboardWindow,
            },
            query: {
                'project_id': projectId,
                'candidate': candidate,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Check Chapter Delivery
     * 只核实原交付请求，返回草稿进度或首次保存结果。
     * @returns ApiResponse_DraftRead_ Successful Response
     * @throws ApiError
     */
    public static checkChapterDelivery({
        chapterId,
        draftId,
        projectId,
        requestBody,
        xStoryboardWindow,
    }: {
        chapterId: string,
        draftId: string,
        projectId: string,
        requestBody: DeliveryRequest,
        xStoryboardWindow?: (string | null),
    }): CancelablePromise<ApiResponse_DraftRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters/{chapter_id}/storyboard-drafts/{draft_id}/delivery-check',
            path: {
                'chapter_id': chapterId,
                'draft_id': draftId,
            },
            headers: {
                'x-storyboard-window': xStoryboardWindow,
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
     * Deliver Chapter Storyboard
     * 确认当前候选。延后交付返回空值，通过草稿读取进度，完成后重放返回首次回执。
     * @returns ApiResponse_Union_CanvasSaved__NoneType__ Successful Response
     * @throws ApiError
     */
    public static deliverChapterStoryboard({
        chapterId,
        draftId,
        projectId,
        requestBody,
        xStoryboardWindow,
    }: {
        chapterId: string,
        draftId: string,
        projectId: string,
        requestBody: DeliveryRequest,
        xStoryboardWindow?: (string | null),
    }): CancelablePromise<ApiResponse_Union_CanvasSaved__NoneType__> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters/{chapter_id}/storyboard-drafts/{draft_id}/deliver',
            path: {
                'chapter_id': chapterId,
                'draft_id': draftId,
            },
            headers: {
                'x-storyboard-window': xStoryboardWindow,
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
     * Submit Storyboard Division Analysis
     * 受理本次草稿的智能划分。
     * @returns ApiResponse_TaskCreatedRead_ Successful Response
     * @throws ApiError
     */
    public static submitStoryboardDivisionAnalysis({
        chapterId,
        draftId,
        projectId,
        requestBody,
        acceptDuplicateChargeFor,
        xStoryboardModel,
        xStoryboardWindow,
    }: {
        chapterId: string,
        draftId: string,
        projectId: string,
        requestBody: DivisionEdit,
        /**
         * 明确接受该次未核实划分任务的重复计费风险
         */
        acceptDuplicateChargeFor?: (string | null),
        xStoryboardModel?: (string | null),
        xStoryboardWindow?: (string | null),
    }): CancelablePromise<ApiResponse_TaskCreatedRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters/{chapter_id}/storyboard-drafts/{draft_id}/analysis',
            path: {
                'chapter_id': chapterId,
                'draft_id': draftId,
            },
            headers: {
                'x-storyboard-model': xStoryboardModel,
                'x-storyboard-window': xStoryboardWindow,
            },
            query: {
                'project_id': projectId,
                'accept_duplicate_charge_for': acceptDuplicateChargeFor,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Storyboard Division Analysis
     * 恢复本次划分任务及建议。
     * @returns ApiResponse_Union_DivisionAnalysis__NoneType__ Successful Response
     * @throws ApiError
     */
    public static storyboardDivisionAnalysis({
        chapterId,
        draftId,
        projectId,
    }: {
        chapterId: string,
        draftId: string,
        projectId: string,
    }): CancelablePromise<ApiResponse_Union_DivisionAnalysis__NoneType__> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/chapters/{chapter_id}/storyboard-drafts/{draft_id}/analysis',
            path: {
                'chapter_id': chapterId,
                'draft_id': draftId,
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
     * Sync Storyboard Explanations
     * 在正文相同的情况下采用已核对的原文补充解释。
     * @returns ApiResponse_DraftRead_ Successful Response
     * @throws ApiError
     */
    public static syncStoryboardExplanations({
        chapterId,
        draftId,
        projectId,
        requestBody,
        xStoryboardWindow,
    }: {
        chapterId: string,
        draftId: string,
        projectId: string,
        requestBody: ExplanationSync,
        xStoryboardWindow?: (string | null),
    }): CancelablePromise<ApiResponse_DraftRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters/{chapter_id}/storyboard-drafts/{draft_id}/source-explanations',
            path: {
                'chapter_id': chapterId,
                'draft_id': draftId,
            },
            headers: {
                'x-storyboard-window': xStoryboardWindow,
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
     * Save Storyboard Context
     * 确认本场拍摄解释、对象与模型。
     * @returns ApiResponse_DraftRead_ Successful Response
     * @throws ApiError
     */
    public static saveStoryboardContext({
        chapterId,
        draftId,
        projectId,
        requestBody,
        xStoryboardWindow,
    }: {
        chapterId: string,
        draftId: string,
        projectId: string,
        requestBody: SceneContextEdit,
        xStoryboardWindow?: (string | null),
    }): CancelablePromise<ApiResponse_DraftRead_> {
        return __request(OpenAPI, {
            method: 'PUT',
            url: '/api/v1/studio/chapters/{chapter_id}/storyboard-drafts/{draft_id}/context',
            path: {
                'chapter_id': chapterId,
                'draft_id': draftId,
            },
            headers: {
                'x-storyboard-window': xStoryboardWindow,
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
     * Apply Storyboard Video Model
     * 设置指定场次的目标视频模型，或批量应用到勾选场次。
     * @returns ApiResponse_DraftRead_ Successful Response
     * @throws ApiError
     */
    public static applyStoryboardVideoModel({
        chapterId,
        draftId,
        projectId,
        requestBody,
        xStoryboardWindow,
    }: {
        chapterId: string,
        draftId: string,
        projectId: string,
        requestBody: BatchVideoModel,
        xStoryboardWindow?: (string | null),
    }): CancelablePromise<ApiResponse_DraftRead_> {
        return __request(OpenAPI, {
            method: 'PUT',
            url: '/api/v1/studio/chapters/{chapter_id}/storyboard-drafts/{draft_id}/video-model',
            path: {
                'chapter_id': chapterId,
                'draft_id': draftId,
            },
            headers: {
                'x-storyboard-window': xStoryboardWindow,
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
     * Storyboard Note Analysis
     * 读取当前草稿的拍摄分析。
     * @returns ApiResponse_DraftAnalysis_ Successful Response
     * @throws ApiError
     */
    public static storyboardNoteAnalysis({
        chapterId,
        draftId,
        projectId,
    }: {
        chapterId: string,
        draftId: string,
        projectId: string,
    }): CancelablePromise<ApiResponse_DraftAnalysis_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/chapters/{chapter_id}/storyboard-drafts/{draft_id}/notes',
            path: {
                'chapter_id': chapterId,
                'draft_id': draftId,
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
     * Analyze Storyboard Notes
     * 分析本草稿采用的整章原文。
     * @returns ApiResponse_TaskCreatedRead_ Successful Response
     * @throws ApiError
     */
    public static analyzeStoryboardNotes({
        chapterId,
        draftId,
        projectId,
        requestId,
        revision,
        xStoryboardModel,
        xStoryboardWindow,
    }: {
        chapterId: string,
        draftId: string,
        projectId: string,
        requestId: string,
        revision: number,
        xStoryboardModel?: (string | null),
        xStoryboardWindow?: (string | null),
    }): CancelablePromise<ApiResponse_TaskCreatedRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters/{chapter_id}/storyboard-drafts/{draft_id}/notes',
            path: {
                'chapter_id': chapterId,
                'draft_id': draftId,
            },
            headers: {
                'x-storyboard-model': xStoryboardModel,
                'x-storyboard-window': xStoryboardWindow,
            },
            query: {
                'project_id': projectId,
                'request_id': requestId,
                'revision': revision,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Extract Storyboard Notes
     * 按指定说明单独提炼拍摄解释。
     * @returns ApiResponse_TaskCreatedRead_ Successful Response
     * @throws ApiError
     */
    public static extractStoryboardNotes({
        chapterId,
        draftId,
        projectId,
        requestId,
        requestBody,
        xStoryboardModel,
        xStoryboardWindow,
    }: {
        chapterId: string,
        draftId: string,
        projectId: string,
        requestId: string,
        requestBody: ExtractionSelection,
        xStoryboardModel?: (string | null),
        xStoryboardWindow?: (string | null),
    }): CancelablePromise<ApiResponse_TaskCreatedRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters/{chapter_id}/storyboard-drafts/{draft_id}/note-extraction',
            path: {
                'chapter_id': chapterId,
                'draft_id': draftId,
            },
            headers: {
                'x-storyboard-model': xStoryboardModel,
                'x-storyboard-window': xStoryboardWindow,
            },
            query: {
                'project_id': projectId,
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
     * Storyboard Note Extraction Preview
     * 读取同一修订的新增拍摄解释候选。
     * @returns ApiResponse_ExtractionPreview_ Successful Response
     * @throws ApiError
     */
    public static storyboardNoteExtractionPreview({
        chapterId,
        draftId,
        projectId,
        taskId,
    }: {
        chapterId: string,
        draftId: string,
        projectId: string,
        taskId: string,
    }): CancelablePromise<ApiResponse_ExtractionPreview_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/chapters/{chapter_id}/storyboard-drafts/{draft_id}/note-extraction',
            path: {
                'chapter_id': chapterId,
                'draft_id': draftId,
            },
            query: {
                'project_id': projectId,
                'task_id': taskId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Storyboard Object Options
     * 读取真实场次的提取状态和备选参考。
     * @returns ApiResponse_ObjectOptions_ Successful Response
     * @throws ApiError
     */
    public static storyboardObjectOptions({
        chapterId,
        draftId,
        projectId,
        sceneId,
    }: {
        chapterId: string,
        draftId: string,
        projectId: string,
        sceneId: string,
    }): CancelablePromise<ApiResponse_ObjectOptions_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/chapters/{chapter_id}/storyboard-drafts/{draft_id}/objects',
            path: {
                'chapter_id': chapterId,
                'draft_id': draftId,
            },
            query: {
                'project_id': projectId,
                'scene_id': sceneId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Extract Storyboard Objects
     * 提取当前场次的对象候选。
     * @returns ApiResponse_TaskCreatedRead_ Successful Response
     * @throws ApiError
     */
    public static extractStoryboardObjects({
        chapterId,
        draftId,
        projectId,
        sceneId,
        requestId,
        discardCandidateRevision,
        xStoryboardModel,
        xStoryboardWindow,
    }: {
        chapterId: string,
        draftId: string,
        projectId: string,
        sceneId: string,
        requestId: string,
        discardCandidateRevision?: (number | null),
        xStoryboardModel?: (string | null),
        xStoryboardWindow?: (string | null),
    }): CancelablePromise<ApiResponse_TaskCreatedRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters/{chapter_id}/storyboard-drafts/{draft_id}/objects',
            path: {
                'chapter_id': chapterId,
                'draft_id': draftId,
            },
            headers: {
                'x-storyboard-model': xStoryboardModel,
                'x-storyboard-window': xStoryboardWindow,
            },
            query: {
                'project_id': projectId,
                'scene_id': sceneId,
                'request_id': requestId,
                'discard_candidate_revision': discardCandidateRevision,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Undo Storyboard Organization
     * 仅恢复最近一次实际改变当前草稿的手动整理。
     * @returns ApiResponse_DraftRead_ Successful Response
     * @throws ApiError
     */
    public static undoStoryboardOrganization({
        chapterId,
        draftId,
        projectId,
        requestBody,
        xStoryboardWindow,
    }: {
        chapterId: string,
        draftId: string,
        projectId: string,
        requestBody: UndoOrganization,
        xStoryboardWindow?: (string | null),
    }): CancelablePromise<ApiResponse_DraftRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters/{chapter_id}/storyboard-drafts/{draft_id}/undo-organization',
            path: {
                'chapter_id': chapterId,
                'draft_id': draftId,
            },
            headers: {
                'x-storyboard-window': xStoryboardWindow,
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
     * Resolve Storyboard Duplicate
     * 对已核对的同场重复成员一次性保存处置。
     * @returns ApiResponse_DraftRead_ Successful Response
     * @throws ApiError
     */
    public static resolveStoryboardDuplicate({
        chapterId,
        draftId,
        projectId,
        requestBody,
        xStoryboardWindow,
    }: {
        chapterId: string,
        draftId: string,
        projectId: string,
        requestBody: DuplicateChoice,
        xStoryboardWindow?: (string | null),
    }): CancelablePromise<ApiResponse_DraftRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters/{chapter_id}/storyboard-drafts/{draft_id}/resolve-duplicate',
            path: {
                'chapter_id': chapterId,
                'draft_id': draftId,
            },
            headers: {
                'x-storyboard-window': xStoryboardWindow,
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
     * Organize Storyboard Objects
     * 只整理当前成员，不触发场次提取。
     * @returns ApiResponse_DraftRead_ Successful Response
     * @throws ApiError
     */
    public static organizeStoryboardObjects({
        chapterId,
        draftId,
        projectId,
        requestBody,
        xStoryboardWindow,
    }: {
        chapterId: string,
        draftId: string,
        projectId: string,
        requestBody: OrganizationRequest,
        xStoryboardWindow?: (string | null),
    }): CancelablePromise<ApiResponse_DraftRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters/{chapter_id}/storyboard-drafts/{draft_id}/object-organization',
            path: {
                'chapter_id': chapterId,
                'draft_id': draftId,
            },
            headers: {
                'x-storyboard-window': xStoryboardWindow,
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
     * Retry Storyboard Object Organization
     * 仅重试失败的对象整理，不重新提取对象。
     * @returns ApiResponse_DraftRead_ Successful Response
     * @throws ApiError
     */
    public static retryStoryboardObjectOrganization({
        chapterId,
        draftId,
        taskId,
        projectId,
        additionalRequests,
        acceptDuplicateForTaskId,
        xStoryboardModel,
        xStoryboardWindow,
    }: {
        chapterId: string,
        draftId: string,
        taskId: string,
        projectId: string,
        additionalRequests?: number,
        /**
         * 仅接受指定原整理任务唯一未决调用的重复计费风险，不能同时追加额度。
         */
        acceptDuplicateForTaskId?: (string | null),
        xStoryboardModel?: (string | null),
        xStoryboardWindow?: (string | null),
    }): CancelablePromise<ApiResponse_DraftRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters/{chapter_id}/storyboard-drafts/{draft_id}/object-organization/{task_id}/retry',
            path: {
                'chapter_id': chapterId,
                'draft_id': draftId,
                'task_id': taskId,
            },
            headers: {
                'x-storyboard-model': xStoryboardModel,
                'x-storyboard-window': xStoryboardWindow,
            },
            query: {
                'project_id': projectId,
                'additional_requests': additionalRequests,
                'accept_duplicate_for_task_id': acceptDuplicateForTaskId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Extract Storyboard Object Batch
     * 按选定的场次分别提取对象，不替换已采用的对象。
     * @returns ApiResponse_DraftRead_ Successful Response
     * @throws ApiError
     */
    public static extractStoryboardObjectBatch({
        chapterId,
        draftId,
        projectId,
        requestBody,
        xStoryboardModel,
        xStoryboardWindow,
    }: {
        chapterId: string,
        draftId: string,
        projectId: string,
        requestBody: ObjectBatch,
        xStoryboardModel?: (string | null),
        xStoryboardWindow?: (string | null),
    }): CancelablePromise<ApiResponse_DraftRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters/{chapter_id}/storyboard-drafts/{draft_id}/object-batch',
            path: {
                'chapter_id': chapterId,
                'draft_id': draftId,
            },
            headers: {
                'x-storyboard-model': xStoryboardModel,
                'x-storyboard-window': xStoryboardWindow,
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
     * Rename Storyboard Identity
     * 只修改已确认的故事身份名称，保留本场称呼和分镜依据。
     * @returns ApiResponse_DraftRead_ Successful Response
     * @throws ApiError
     */
    public static renameStoryboardIdentity({
        chapterId,
        draftId,
        storyId,
        projectId,
        requestBody,
        xStoryboardWindow,
    }: {
        chapterId: string,
        draftId: string,
        storyId: string,
        projectId: string,
        requestBody: StoryNameEdit,
        xStoryboardWindow?: (string | null),
    }): CancelablePromise<ApiResponse_DraftRead_> {
        return __request(OpenAPI, {
            method: 'PATCH',
            url: '/api/v1/studio/chapters/{chapter_id}/storyboard-drafts/{draft_id}/story-names/{story_id}',
            path: {
                'chapter_id': chapterId,
                'draft_id': draftId,
                'story_id': storyId,
            },
            headers: {
                'x-storyboard-window': xStoryboardWindow,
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
     * Storyboard Cross Scene Objects
     * 核对本方案全部场次的对象和参考。
     * @returns ApiResponse_CrossSceneOverview_ Successful Response
     * @throws ApiError
     */
    public static storyboardCrossSceneObjects({
        chapterId,
        draftId,
        projectId,
    }: {
        chapterId: string,
        draftId: string,
        projectId: string,
    }): CancelablePromise<ApiResponse_CrossSceneOverview_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/chapters/{chapter_id}/storyboard-drafts/{draft_id}/cross-scene-objects',
            path: {
                'chapter_id': chapterId,
                'draft_id': draftId,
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
     * Adopt Cross Scene Objects
     * 原子保存本批正式修改和采用决定。回执丢失时可按原修订和决定重试，后续修订会使回执失效。
     * @returns ApiResponse_DraftRead_ Successful Response
     * @throws ApiError
     */
    public static adoptCrossSceneObjects({
        chapterId,
        draftId,
        projectId,
        requestBody,
        xStoryboardWindow,
    }: {
        chapterId: string,
        draftId: string,
        projectId: string,
        requestBody: CrossSceneAdoption,
        xStoryboardWindow?: (string | null),
    }): CancelablePromise<ApiResponse_DraftRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters/{chapter_id}/storyboard-drafts/{draft_id}/cross-scene-objects',
            path: {
                'chapter_id': chapterId,
                'draft_id': draftId,
            },
            headers: {
                'x-storyboard-window': xStoryboardWindow,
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
     * Analyze Chapter Draft
     * 分析未保存的章节内容，成果仅归本次草稿。首次或整章分析可用 review_segments 在受理前核对分段。
     *
     * 需要核对时返回 409 与预计范围，受理后返回任务标识、状态及 meta.source_plan 估计。
     * @returns ApiResponse_TaskCreatedRead_ Successful Response
     * @throws ApiError
     */
    public static analyzeChapterDraft({
        requestBody,
        xStoryboardModel,
    }: {
        requestBody: DraftAnalysisRequest,
        xStoryboardModel?: (string | null),
    }): CancelablePromise<ApiResponse_TaskCreatedRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters/drafts/analysis/tasks',
            headers: {
                'x-storyboard-model': xStoryboardModel,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Analyze Chapter Source
     * 创建已保存原文的分析任务，或用 decision 答复、批准追加、拒绝或停止原任务。
     *
     * 返回新建或接续的任务标识及状态。首次或整章分析可通过 review_segments 在受理前核对分段，
     * 需要分段时返回 409 和预计范围。受理后 meta.source_plan 提供冻结的估计。
     * @returns ApiResponse_TaskCreatedRead_ Successful Response
     * @throws ApiError
     */
    public static analyzeChapterSource({
        chapterId,
        requestBody,
        xStoryboardModel,
    }: {
        chapterId: string,
        requestBody: SourceAnalysisRequest,
        xStoryboardModel?: (string | null),
    }): CancelablePromise<ApiResponse_TaskCreatedRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters/{chapter_id}/analysis/tasks',
            path: {
                'chapter_id': chapterId,
            },
            headers: {
                'x-storyboard-model': xStoryboardModel,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                409: `分析依据已改变，或原操作尚有待核实的请求`,
                422: `Validation Error`,
            },
        });
    }
    /**
     * Preview Production Objects
     * 未建档时只预览当前正式稿，依据变化后须重新打开。
     * @returns ApiResponse_list_ProductionObject__ Successful Response
     * @throws ApiError
     */
    public static previewProductionObjects({
        chapterId,
        basisVersion,
    }: {
        chapterId: string,
        basisVersion: string,
    }): CancelablePromise<ApiResponse_list_ProductionObject__> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/chapters/{chapter_id}/production-objects',
            path: {
                'chapter_id': chapterId,
            },
            query: {
                'basis_version': basisVersion,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * List Shooting Plans
     * 本章已保存的拍摄方案。
     * @returns ApiResponse_list_PlanSummary__ Successful Response
     * @throws ApiError
     */
    public static listShootingPlans({
        chapterId,
    }: {
        chapterId: string,
    }): CancelablePromise<ApiResponse_list_PlanSummary__> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/chapters/{chapter_id}/shooting-plans',
            path: {
                'chapter_id': chapterId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Get Shooting Plan
     * 读取指定方案实际采用的正式剧本。
     * @returns ApiResponse_PlanRead_ Successful Response
     * @throws ApiError
     */
    public static getShootingPlan({
        chapterId,
        planId,
    }: {
        chapterId: string,
        planId: string,
    }): CancelablePromise<ApiResponse_PlanRead_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/chapters/{chapter_id}/shooting-plans/{plan_id}',
            path: {
                'chapter_id': chapterId,
                'plan_id': planId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Discard Shooting Plan
     * 按预览放弃未交付方案或同时删除方案与配对画布。
     * @returns ApiResponse_NoneType_ Successful Response
     * @throws ApiError
     */
    public static discardShootingPlan({
        chapterId,
        planId,
        token,
        canvasId,
    }: {
        chapterId: string,
        planId: string,
        token: string,
        /**
         * 成对删除时必须明确确认预览中的画布编号
         */
        canvasId?: (string | null),
    }): CancelablePromise<ApiResponse_NoneType_> {
        return __request(OpenAPI, {
            method: 'DELETE',
            url: '/api/v1/studio/chapters/{chapter_id}/shooting-plans/{plan_id}',
            path: {
                'chapter_id': chapterId,
                'plan_id': planId,
            },
            query: {
                'token': token,
                'canvas_id': canvasId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Save Shooting Plan
     * 同次创建始终使用相同的方案编号。
     * @returns ApiResponse_PlanRead_ Successful Response
     * @throws ApiError
     */
    public static saveShootingPlan({
        chapterId,
        planId,
        requestBody,
    }: {
        chapterId: string,
        planId: string,
        requestBody: PlanSave,
    }): CancelablePromise<ApiResponse_PlanRead_> {
        return __request(OpenAPI, {
            method: 'PUT',
            url: '/api/v1/studio/chapters/{chapter_id}/shooting-plans/{plan_id}',
            path: {
                'chapter_id': chapterId,
                'plan_id': planId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Plan Assistant History
     * 按方案读取原场次与专业，不触发模型调用。
     * @returns ApiResponse_list_PlanExchange__ Successful Response
     * @throws ApiError
     */
    public static planAssistantHistory({
        chapterId,
        planId,
    }: {
        chapterId: string,
        planId: string,
    }): CancelablePromise<ApiResponse_list_PlanExchange__> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/chapters/{chapter_id}/shooting-plans/{plan_id}/assistant',
            path: {
                'chapter_id': chapterId,
                'plan_id': planId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Discuss Shooting Plan
     * 使用已保存的场次依据讨论专业设计。
     * @returns ApiResponse_PlanExchange_ Successful Response
     * @throws ApiError
     */
    public static discussShootingPlan({
        chapterId,
        planId,
        requestBody,
    }: {
        chapterId: string,
        planId: string,
        requestBody: PlanDiscussion,
    }): CancelablePromise<ApiResponse_PlanExchange_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters/{chapter_id}/shooting-plans/{plan_id}/assistant',
            path: {
                'chapter_id': chapterId,
                'plan_id': planId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Preview Plan Discard
     * 核对方案及已配对画布的内容、任务、引用和历史。
     * @returns ApiResponse_PlanDiscardPreview_ Successful Response
     * @throws ApiError
     */
    public static previewPlanDiscard({
        chapterId,
        planId,
    }: {
        chapterId: string,
        planId: string,
    }): CancelablePromise<ApiResponse_PlanDiscardPreview_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/chapters/{chapter_id}/shooting-plans/{plan_id}/discard-preview',
            path: {
                'chapter_id': chapterId,
                'plan_id': planId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Edit Shooting Plan
     * 取得、续期、接管或释放独立于画布的方案编辑权。
     * @returns ApiResponse_PlanEditorRead_ Successful Response
     * @throws ApiError
     */
    public static editShootingPlan({
        chapterId,
        planId,
        requestBody,
    }: {
        chapterId: string,
        planId: string,
        requestBody: PlanEditorRequest,
    }): CancelablePromise<ApiResponse_PlanEditorRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters/{chapter_id}/shooting-plans/{plan_id}/editor',
            path: {
                'chapter_id': chapterId,
                'plan_id': planId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Get Increment Receipt
     * 按原主体和方案核实增量结果。空结果仍待核实。
     * @returns ApiResponse_Union_DesignUpdateReceipt__DynamicUpdateReceipt__VideoConfigReceipt__PromptFillReceipt__PromptReplaceReceipt__ Successful Response
     * @throws ApiError
     */
    public static getIncrementReceipt({
        chapterId,
        planId,
        requestId,
        projectId,
    }: {
        chapterId: string,
        planId: string,
        requestId: string,
        projectId: string,
    }): CancelablePromise<ApiResponse_Union_DesignUpdateReceipt__DynamicUpdateReceipt__VideoConfigReceipt__PromptFillReceipt__PromptReplaceReceipt__> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/chapters/{chapter_id}/shooting-plans/{plan_id}/increment-receipts/{request_id}',
            path: {
                'chapter_id': chapterId,
                'plan_id': planId,
                'request_id': requestId,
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
     * Get Plan Delivery Receipt
     * 只读本人提交的原交付范围。空结果仍待核实，不授权重送。
     * @returns ApiResponse_FirstDeliveryReceipt_ Successful Response
     * @throws ApiError
     */
    public static getPlanDeliveryReceipt({
        chapterId,
        planId,
        requestId,
        projectId,
    }: {
        chapterId: string,
        planId: string,
        requestId: string,
        projectId: string,
    }): CancelablePromise<ApiResponse_FirstDeliveryReceipt_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/chapters/{chapter_id}/shooting-plans/{plan_id}/delivery-receipts/{request_id}',
            path: {
                'chapter_id': chapterId,
                'plan_id': planId,
                'request_id': requestId,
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
     * Deliver First Shot
     * 按正式方案的所选镜头创建可编辑画布，支持逐人调度及片段指定用图，复用指定项目图片，外部制作、黑场、纯声音与后期仅保留说明。主拍法下待生成的图片和视频位置各建一张生成卡，按位置带入已采用正文及核实的素材引用，缺正文时留空。
     * @returns ApiResponse_FirstDeliveryReceipt_ Successful Response
     * @throws ApiError
     */
    public static deliverFirstShot({
        chapterId,
        planId,
        projectId,
        requestBody,
    }: {
        chapterId: string,
        planId: string,
        projectId: string,
        requestBody: FirstDeliveryRequest,
    }): CancelablePromise<ApiResponse_FirstDeliveryReceipt_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters/{chapter_id}/shooting-plans/{plan_id}/first-delivery',
            path: {
                'chapter_id': chapterId,
                'plan_id': planId,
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
     * Review Prompt
     * 列出已采用正文和对应空白生成卡。
     * @returns ApiResponse_PromptFillReview_ Successful Response
     * @throws ApiError
     */
    public static reviewPrompt({
        chapterId,
        planId,
        projectId,
    }: {
        chapterId: string,
        planId: string,
        projectId: string,
    }): CancelablePromise<ApiResponse_PromptFillReview_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/chapters/{chapter_id}/shooting-plans/{plan_id}/fill-prompt',
            path: {
                'chapter_id': chapterId,
                'plan_id': planId,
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
     * Apply Prompt
     * 核对双方修订和实际引用，仅填入指定空白生成卡。
     * @returns ApiResponse_PromptFillReceipt_ Successful Response
     * @throws ApiError
     */
    public static applyPrompt({
        chapterId,
        planId,
        projectId,
        requestBody,
    }: {
        chapterId: string,
        planId: string,
        projectId: string,
        requestBody: PromptFillRequest,
    }): CancelablePromise<ApiResponse_PromptFillReceipt_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters/{chapter_id}/shooting-plans/{plan_id}/fill-prompt',
            path: {
                'chapter_id': chapterId,
                'plan_id': planId,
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
     * Replace Prompts
     * 逐卡核对已有正文，一次确认选中的整份候选。
     * @returns ApiResponse_PromptReplaceReceipt_ Successful Response
     * @throws ApiError
     */
    public static replacePrompts({
        chapterId,
        planId,
        projectId,
        requestBody,
    }: {
        chapterId: string,
        planId: string,
        projectId: string,
        requestBody: PromptReplaceRequest,
    }): CancelablePromise<ApiResponse_PromptReplaceReceipt_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters/{chapter_id}/shooting-plans/{plan_id}/replace-prompts',
            path: {
                'chapter_id': chapterId,
                'plan_id': planId,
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
     * Review Video Config
     * 对照已交付视频卡的相关配置与上次实际应用值。
     * @returns ApiResponse_VideoConfigReview_ Successful Response
     * @throws ApiError
     */
    public static reviewVideoConfig({
        chapterId,
        planId,
        projectId,
    }: {
        chapterId: string,
        planId: string,
        projectId: string,
    }): CancelablePromise<ApiResponse_VideoConfigReview_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/chapters/{chapter_id}/shooting-plans/{plan_id}/video-config',
            path: {
                'chapter_id': chapterId,
                'plan_id': planId,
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
     * Apply Video Config
     * 锁定双方修订，原位更新指定生成卡的无冲突配置，保留正文和其他参数。
     * @returns ApiResponse_VideoConfigReceipt_ Successful Response
     * @throws ApiError
     */
    public static applyVideoConfig({
        chapterId,
        planId,
        projectId,
        requestBody,
    }: {
        chapterId: string,
        planId: string,
        projectId: string,
        requestBody: VideoConfigRequest,
    }): CancelablePromise<ApiResponse_VideoConfigReceipt_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters/{chapter_id}/shooting-plans/{plan_id}/video-config',
            path: {
                'chapter_id': chapterId,
                'plan_id': planId,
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
     * Undo Delivery
     * 仅撤销配对画布上本批仍可安全恢复的镜头设计、生成配置、制作输入与正文。
     * @returns ApiResponse_DeliveryUndoReceipt_ Successful Response
     * @throws ApiError
     */
    public static undoDelivery({
        chapterId,
        planId,
        canvasId,
        canvasRevision,
        deliveryRevision,
        projectId,
    }: {
        chapterId: string,
        planId: string,
        canvasId: string,
        canvasRevision: number,
        deliveryRevision: number,
        projectId: string,
    }): CancelablePromise<ApiResponse_DeliveryUndoReceipt_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters/{chapter_id}/shooting-plans/{plan_id}/undo-delivery',
            path: {
                'chapter_id': chapterId,
                'plan_id': planId,
            },
            query: {
                'canvas_id': canvasId,
                'canvas_revision': canvasRevision,
                'delivery_revision': deliveryRevision,
                'project_id': projectId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Review Dynamic
     * 按生成卡核对共同决定的动态引用展开，不修改画布。
     * @returns ApiResponse_dict_str__DynamicExpansion__ Successful Response
     * @throws ApiError
     */
    public static reviewDynamic({
        chapterId,
        planId,
        revision,
        canvasRevision,
        role,
        sharedIndex,
        projectId,
    }: {
        chapterId: string,
        planId: string,
        revision: number,
        canvasRevision: number,
        role: 'direction' | 'performance' | 'staging' | 'cinematography' | 'continuity' | 'prompt',
        sharedIndex: number,
        projectId: string,
    }): CancelablePromise<ApiResponse_dict_str__DynamicExpansion__> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/chapters/{chapter_id}/shooting-plans/{plan_id}/dynamic',
            path: {
                'chapter_id': chapterId,
                'plan_id': planId,
            },
            query: {
                'revision': revision,
                'canvas_revision': canvasRevision,
                'role': role,
                'shared_index': sharedIndex,
                'project_id': projectId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Apply Dynamic
     * 只把获准范围内的共同决定写入画布，正文与共同来源保留。
     * @returns ApiResponse_DynamicUpdateReceipt_ Successful Response
     * @throws ApiError
     */
    public static applyDynamic({
        chapterId,
        planId,
        projectId,
        requestBody,
    }: {
        chapterId: string,
        planId: string,
        projectId: string,
        requestBody: DynamicUpdateRequest,
    }): CancelablePromise<ApiResponse_DynamicUpdateReceipt_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters/{chapter_id}/shooting-plans/{plan_id}/apply-dynamic',
            path: {
                'chapter_id': chapterId,
                'plan_id': planId,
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
     * Apply Plan Design
     * 按双方修订核对并原位应用已选的无冲突镜头设计。
     * @returns ApiResponse_DesignUpdateReceipt_ Successful Response
     * @throws ApiError
     */
    public static applyPlanDesign({
        chapterId,
        planId,
        projectId,
        requestBody,
    }: {
        chapterId: string,
        planId: string,
        projectId: string,
        requestBody: DesignUpdateRequest,
    }): CancelablePromise<ApiResponse_DesignUpdateReceipt_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters/{chapter_id}/shooting-plans/{plan_id}/apply-design',
            path: {
                'chapter_id': chapterId,
                'plan_id': planId,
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
     * Withdraw Plan Shot
     * 单独撤下已停止交付的镜卡，保留其他卡片及配对。
     * @returns ApiResponse_ShotWithdrawal_ Successful Response
     * @throws ApiError
     */
    public static withdrawPlanShot({
        chapterId,
        planId,
        projectId,
        requestBody,
    }: {
        chapterId: string,
        planId: string,
        projectId: string,
        requestBody: WithdrawShotRequest,
    }): CancelablePromise<ApiResponse_ShotWithdrawal_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters/{chapter_id}/shooting-plans/{plan_id}/withdraw-shot',
            path: {
                'chapter_id': chapterId,
                'plan_id': planId,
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
     * Add Plan Shots
     * 向首交画布加入所选镜头或补入主拍法指定位置，复用已有镜头和来源。
     * @returns ApiResponse_FirstDeliveryReceipt_ Successful Response
     * @throws ApiError
     */
    public static addPlanShots({
        chapterId,
        planId,
        projectId,
        requestBody,
    }: {
        chapterId: string,
        planId: string,
        projectId: string,
        requestBody: FirstDeliveryRequest,
    }): CancelablePromise<ApiResponse_FirstDeliveryReceipt_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters/{chapter_id}/shooting-plans/{plan_id}/add-shots',
            path: {
                'chapter_id': chapterId,
                'plan_id': planId,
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
     * Sync Shooting Plan
     * 预览或明确确认整套方案换稿，不自动发起任务。
     * @returns ApiResponse_PlanSyncResult_ Successful Response
     * @throws ApiError
     */
    public static syncShootingPlan({
        chapterId,
        planId,
        requestBody,
    }: {
        chapterId: string,
        planId: string,
        requestBody: PlanSync,
    }): CancelablePromise<ApiResponse_PlanSyncResult_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters/{chapter_id}/shooting-plans/{plan_id}/sync',
            path: {
                'chapter_id': chapterId,
                'plan_id': planId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Copy Shooting Plan
     * 按选定类别另建独立方案，预览只核对不保存。
     * @returns ApiResponse_PlanRead_ Successful Response
     * @throws ApiError
     */
    public static copyShootingPlan({
        chapterId,
        planId,
        requestBody,
        preview,
    }: {
        chapterId: string,
        planId: string,
        requestBody: PlanCopy,
        preview?: (boolean | null),
    }): CancelablePromise<ApiResponse_PlanRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters/{chapter_id}/shooting-plans/{plan_id}/copies',
            path: {
                'chapter_id': chapterId,
                'plan_id': planId,
            },
            query: {
                'preview': preview,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Generate Plan Direction
     * 明确授权后从当前方案范围生成导演、美术、摄影、走位、表演、剪辑或声音候选，或补查制作对象。组合或分开协作仅补本场美术、摄影与所选条目声音。
     * @returns ApiResponse_TaskCreatedRead_ Successful Response
     * @throws ApiError
     */
    public static generatePlanDirection({
        chapterId,
        planId,
        requestBody,
    }: {
        chapterId: string,
        planId: string,
        requestBody: DirectionRequest,
    }): CancelablePromise<ApiResponse_TaskCreatedRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chapters/{chapter_id}/shooting-plans/{plan_id}/direction-tasks',
            path: {
                'chapter_id': chapterId,
                'plan_id': planId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
}

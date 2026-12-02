/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AIRequest } from '../models/AIRequest';
import type { ApiResponse_CanvasRead_ } from '../models/ApiResponse_CanvasRead_';
import type { ApiResponse_ChapterOverview_ } from '../models/ApiResponse_ChapterOverview_';
import type { ApiResponse_ChapterSequences_ } from '../models/ApiResponse_ChapterSequences_';
import type { ApiResponse_ChapterWorkbenchManagement_ } from '../models/ApiResponse_ChapterWorkbenchManagement_';
import type { ApiResponse_DivisionAnalysisDetail_ } from '../models/ApiResponse_DivisionAnalysisDetail_';
import type { ApiResponse_DivisionHistoryPage_ } from '../models/ApiResponse_DivisionHistoryPage_';
import type { ApiResponse_DivisionPreview_ } from '../models/ApiResponse_DivisionPreview_';
import type { ApiResponse_DivisionSaved_ } from '../models/ApiResponse_DivisionSaved_';
import type { ApiResponse_DivisionVersionDetail_ } from '../models/ApiResponse_DivisionVersionDetail_';
import type { ApiResponse_list_SequenceRead__ } from '../models/ApiResponse_list_SequenceRead__';
import type { ApiResponse_list_StoryboardTaskSummary__ } from '../models/ApiResponse_list_StoryboardTaskSummary__';
import type { ApiResponse_SceneCanvasesRead_ } from '../models/ApiResponse_SceneCanvasesRead_';
import type { ApiResponse_SceneObjectCandidateReceipt_ } from '../models/ApiResponse_SceneObjectCandidateReceipt_';
import type { ApiResponse_SceneObjectCandidateReview_ } from '../models/ApiResponse_SceneObjectCandidateReview_';
import type { ApiResponse_SceneObjectsRead_ } from '../models/ApiResponse_SceneObjectsRead_';
import type { ApiResponse_SceneObjectTaskRead_ } from '../models/ApiResponse_SceneObjectTaskRead_';
import type { ApiResponse_SequenceRead_ } from '../models/ApiResponse_SequenceRead_';
import type { ApiResponse_ShootingCheckRead_ } from '../models/ApiResponse_ShootingCheckRead_';
import type { ApiResponse_ShootingExplanationRead_ } from '../models/ApiResponse_ShootingExplanationRead_';
import type { ApiResponse_StoryboardBasis_ } from '../models/ApiResponse_StoryboardBasis_';
import type { ApiResponse_StoryboardDiff_ } from '../models/ApiResponse_StoryboardDiff_';
import type { ApiResponse_StoryboardRetryBasis_ } from '../models/ApiResponse_StoryboardRetryBasis_';
import type { ApiResponse_StoryboardTaskRead_ } from '../models/ApiResponse_StoryboardTaskRead_';
import type { ApiResponse_TaskAccepted_ } from '../models/ApiResponse_TaskAccepted_';
import type { ApiResponse_TaskCreatedRead_ } from '../models/ApiResponse_TaskCreatedRead_';
import type { ApiResponse_Union_DivisionSaved__NoneType__ } from '../models/ApiResponse_Union_DivisionSaved__NoneType__';
import type { ApiResponse_Union_ShootingCheckRead__NoneType__ } from '../models/ApiResponse_Union_ShootingCheckRead__NoneType__';
import type { DivisionDraft } from '../models/DivisionDraft';
import type { DivisionSave } from '../models/DivisionSave';
import type { DivisionTaskRequest } from '../models/DivisionTaskRequest';
import type { ObjectExtractionRequest } from '../models/ObjectExtractionRequest';
import type { SceneCanvasCreate } from '../models/SceneCanvasCreate';
import type { SceneObjectCandidateApplication } from '../models/SceneObjectCandidateApplication';
import type { SceneObjectChoice } from '../models/SceneObjectChoice';
import type { SequenceCreate } from '../models/SequenceCreate';
import type { SequenceUpdate } from '../models/SequenceUpdate';
import type { ShootingCheckRequest } from '../models/ShootingCheckRequest';
import type { ShootingExplanationSave } from '../models/ShootingExplanationSave';
import type { StoryboardApplication } from '../models/StoryboardApplication';
import type { StoryboardCheckRequest } from '../models/StoryboardCheckRequest';
import type { StoryboardProductionRequest } from '../models/StoryboardProductionRequest';
import type { StoryboardReextractRequest } from '../models/StoryboardReextractRequest';
import type { StoryboardRequest } from '../models/StoryboardRequest';
import type { StoryboardRestore } from '../models/StoryboardRestore';
import type { StoryboardRetry } from '../models/StoryboardRetry';
import type { CancelablePromise } from '../core/CancelablePromise';
import { OpenAPI } from '../core/OpenAPI';
import { request as __request } from '../core/request';
export class StudioDirectingService {
    /**
     * Chapter
     * 返回章节原文和有序场次。
     * @returns ApiResponse_ChapterSequences_ Successful Response
     * @throws ApiError
     */
    public static directingChapter({
        projectId,
        chapterId,
    }: {
        projectId: string,
        chapterId: string,
    }): CancelablePromise<ApiResponse_ChapterSequences_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/projects/{project_id}/directing/chapters/{chapter_id}',
            path: {
                'project_id': projectId,
                'chapter_id': chapterId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Shooting Check Latest
     * 按原文版本读取最近一次整章检查。
     * @returns ApiResponse_Union_ShootingCheckRead__NoneType__ Successful Response
     * @throws ApiError
     */
    public static directingShootingCheckLatest({
        projectId,
        chapterId,
        sourceVersion,
    }: {
        projectId: string,
        chapterId: string,
        sourceVersion: string,
    }): CancelablePromise<ApiResponse_Union_ShootingCheckRead__NoneType__> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/projects/{project_id}/directing/chapters/{chapter_id}/shooting-checks',
            path: {
                'project_id': projectId,
                'chapter_id': chapterId,
            },
            query: {
                'source_version': sourceVersion,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Shooting Check Submit
     * 检查整章原文及其拍摄解释。
     * @returns ApiResponse_ShootingCheckRead_ Successful Response
     * @throws ApiError
     */
    public static directingShootingCheckSubmit({
        projectId,
        chapterId,
        requestBody,
    }: {
        projectId: string,
        chapterId: string,
        requestBody: ShootingCheckRequest,
    }): CancelablePromise<ApiResponse_ShootingCheckRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/projects/{project_id}/directing/chapters/{chapter_id}/shooting-checks',
            path: {
                'project_id': projectId,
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
     * Create Shooting Check Task
     * 创建整章拍摄检查任务，通过同一个任务 ID 读取报告。
     * @returns ApiResponse_TaskCreatedRead_ Successful Response
     * @throws ApiError
     */
    public static directingCreateShootingCheckTask({
        projectId,
        chapterId,
        requestBody,
    }: {
        projectId: string,
        chapterId: string,
        requestBody: ShootingCheckRequest,
    }): CancelablePromise<ApiResponse_TaskCreatedRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/projects/{project_id}/directing/chapters/{chapter_id}/shooting-checks/tasks',
            path: {
                'project_id': projectId,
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
     * Shooting Check Read
     * 读取当前或历史检查的原始结果。
     * @returns ApiResponse_ShootingCheckRead_ Successful Response
     * @throws ApiError
     */
    public static directingShootingCheckRead({
        projectId,
        chapterId,
        taskId,
    }: {
        projectId: string,
        chapterId: string,
        taskId: string,
    }): CancelablePromise<ApiResponse_ShootingCheckRead_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/projects/{project_id}/directing/chapters/{chapter_id}/shooting-checks/{task_id}',
            path: {
                'project_id': projectId,
                'chapter_id': chapterId,
                'task_id': taskId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Shooting Explanations
     * 读取当前选择的原文版本的拍摄解释。
     * @returns ApiResponse_ShootingExplanationRead_ Successful Response
     * @throws ApiError
     */
    public static directingShootingExplanations({
        projectId,
        chapterId,
        sourceVersion,
    }: {
        projectId: string,
        chapterId: string,
        sourceVersion: string,
    }): CancelablePromise<ApiResponse_ShootingExplanationRead_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/projects/{project_id}/directing/chapters/{chapter_id}/shooting-explanations',
            path: {
                'project_id': projectId,
                'chapter_id': chapterId,
            },
            query: {
                'source_version': sourceVersion,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Save Shooting Explanations
     * 独立保存拍摄解释。
     * @returns ApiResponse_ShootingExplanationRead_ Successful Response
     * @throws ApiError
     */
    public static directingShootingExplanationsSave({
        projectId,
        chapterId,
        requestBody,
    }: {
        projectId: string,
        chapterId: string,
        requestBody: ShootingExplanationSave,
    }): CancelablePromise<ApiResponse_ShootingExplanationRead_> {
        return __request(OpenAPI, {
            method: 'PUT',
            url: '/api/v1/studio/projects/{project_id}/directing/chapters/{chapter_id}/shooting-explanations',
            path: {
                'project_id': projectId,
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
     * Scene Canvases
     * 读取场次准备页的原文摘要与独立画布。
     * @returns ApiResponse_SceneCanvasesRead_ Successful Response
     * @throws ApiError
     */
    public static directingSceneCanvases({
        projectId,
        chapterId,
        sequenceId,
    }: {
        projectId: string,
        chapterId: string,
        sequenceId: string,
    }): CancelablePromise<ApiResponse_SceneCanvasesRead_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/projects/{project_id}/directing/chapters/{chapter_id}/sequences/{sequence_id}/canvases',
            path: {
                'project_id': projectId,
                'chapter_id': chapterId,
                'sequence_id': sequenceId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Create Scene Canvas
     * 建立本场空白画布及固定原文依据。
     * @returns ApiResponse_CanvasRead_ Successful Response
     * @throws ApiError
     */
    public static directingSceneCanvasCreate({
        projectId,
        chapterId,
        sequenceId,
        requestBody,
    }: {
        projectId: string,
        chapterId: string,
        sequenceId: string,
        requestBody: SceneCanvasCreate,
    }): CancelablePromise<ApiResponse_CanvasRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/projects/{project_id}/directing/chapters/{chapter_id}/sequences/{sequence_id}/canvases',
            path: {
                'project_id': projectId,
                'chapter_id': chapterId,
                'sequence_id': sequenceId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Scene Objects
     * 读取当前对象候选、准备图片及最近的提取任务。
     * @returns ApiResponse_SceneObjectsRead_ Successful Response
     * @throws ApiError
     */
    public static directingSceneObjects({
        projectId,
        chapterId,
        sequenceId,
    }: {
        projectId: string,
        chapterId: string,
        sequenceId: string,
    }): CancelablePromise<ApiResponse_SceneObjectsRead_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/projects/{project_id}/directing/chapters/{chapter_id}/sequences/{sequence_id}/objects',
            path: {
                'project_id': projectId,
                'chapter_id': chapterId,
                'sequence_id': sequenceId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Extract Scene Objects
     * 明确启动场次对象提取，不提交媒体或分镜。
     * @returns ApiResponse_SceneObjectTaskRead_ Successful Response
     * @throws ApiError
     */
    public static directingSceneObjectExtract({
        projectId,
        chapterId,
        sequenceId,
        requestBody,
    }: {
        projectId: string,
        chapterId: string,
        sequenceId: string,
        requestBody: ObjectExtractionRequest,
    }): CancelablePromise<ApiResponse_SceneObjectTaskRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/projects/{project_id}/directing/chapters/{chapter_id}/sequences/{sequence_id}/objects/extractions',
            path: {
                'project_id': projectId,
                'chapter_id': chapterId,
                'sequence_id': sequenceId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Read Scene Object Candidate
     * 读取指定对象提取任务，可用时返回冻结对象和当前准备的整批差异。
     * @returns ApiResponse_SceneObjectCandidateReview_ Successful Response
     * @throws ApiError
     */
    public static directingSceneObjectCandidate({
        projectId,
        chapterId,
        sequenceId,
        taskId,
    }: {
        projectId: string,
        chapterId: string,
        sequenceId: string,
        taskId: string,
    }): CancelablePromise<ApiResponse_SceneObjectCandidateReview_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/projects/{project_id}/directing/chapters/{chapter_id}/sequences/{sequence_id}/objects/extractions/{task_id}/candidate',
            path: {
                'project_id': projectId,
                'chapter_id': chapterId,
                'sequence_id': sequenceId,
                'task_id': taskId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Discard Scene Object Candidate
     * 忽略本次未应用候选，保留已保存的对象与资源引用。
     * @returns ApiResponse_SceneObjectTaskRead_ Successful Response
     * @throws ApiError
     */
    public static directingSceneObjectCandidateDiscard({
        projectId,
        chapterId,
        sequenceId,
        taskId,
    }: {
        projectId: string,
        chapterId: string,
        sequenceId: string,
        taskId: string,
    }): CancelablePromise<ApiResponse_SceneObjectTaskRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/projects/{project_id}/directing/chapters/{chapter_id}/sequences/{sequence_id}/objects/extractions/{task_id}/discard',
            path: {
                'project_id': projectId,
                'chapter_id': chapterId,
                'sequence_id': sequenceId,
                'task_id': taskId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Apply Scene Object Candidate
     * 确认应用已核对的整批对象，响应未知可用相同命令核实。
     * @returns ApiResponse_SceneObjectCandidateReceipt_ Successful Response
     * @throws ApiError
     */
    public static directingSceneObjectCandidateApply({
        projectId,
        chapterId,
        sequenceId,
        taskId,
        requestBody,
    }: {
        projectId: string,
        chapterId: string,
        sequenceId: string,
        taskId: string,
        requestBody: SceneObjectCandidateApplication,
    }): CancelablePromise<ApiResponse_SceneObjectCandidateReceipt_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/projects/{project_id}/directing/chapters/{chapter_id}/sequences/{sequence_id}/objects/extractions/{task_id}/apply',
            path: {
                'project_id': projectId,
                'chapter_id': chapterId,
                'sequence_id': sequenceId,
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
     * Choose Scene Object Reference
     * 只保存本场对象候选的资产和参考图片选择。
     * @returns ApiResponse_SceneObjectsRead_ Successful Response
     * @throws ApiError
     */
    public static directingSceneObjectChoose({
        projectId,
        chapterId,
        sequenceId,
        objectId,
        requestBody,
    }: {
        projectId: string,
        chapterId: string,
        sequenceId: string,
        objectId: string,
        requestBody: SceneObjectChoice,
    }): CancelablePromise<ApiResponse_SceneObjectsRead_> {
        return __request(OpenAPI, {
            method: 'PUT',
            url: '/api/v1/studio/projects/{project_id}/directing/chapters/{chapter_id}/sequences/{sequence_id}/objects/{object_id}',
            path: {
                'project_id': projectId,
                'chapter_id': chapterId,
                'sequence_id': sequenceId,
                'object_id': objectId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Submit Storyboard
     * 显式建立目标画布并提交文本分镜任务。
     * @returns ApiResponse_StoryboardTaskRead_ Successful Response
     * @throws ApiError
     */
    public static directingStoryboardSubmit({
        projectId,
        chapterId,
        sequenceId,
        requestBody,
    }: {
        projectId: string,
        chapterId: string,
        sequenceId: string,
        requestBody: StoryboardRequest,
    }): CancelablePromise<ApiResponse_StoryboardTaskRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/projects/{project_id}/directing/chapters/{chapter_id}/sequences/{sequence_id}/storyboards',
            path: {
                'project_id': projectId,
                'chapter_id': chapterId,
                'sequence_id': sequenceId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * List Storyboards
     * 读取本场或本画布近期任务的真实状态。
     * @returns ApiResponse_list_StoryboardTaskSummary__ Successful Response
     * @throws ApiError
     */
    public static directingStoryboardList({
        projectId,
        chapterId,
        sequenceId,
        canvasId,
    }: {
        projectId: string,
        chapterId: string,
        sequenceId: string,
        canvasId?: (string | null),
    }): CancelablePromise<ApiResponse_list_StoryboardTaskSummary__> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/projects/{project_id}/directing/chapters/{chapter_id}/sequences/{sequence_id}/storyboards',
            path: {
                'project_id': projectId,
                'chapter_id': chapterId,
                'sequence_id': sequenceId,
            },
            query: {
                'canvas_id': canvasId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Submit Storyboard Production
     * Select a model for the retained design and submit planning on the same canvas.
     * @returns ApiResponse_StoryboardTaskRead_ Successful Response
     * @throws ApiError
     */
    public static directingStoryboardProduction({
        projectId,
        chapterId,
        sequenceId,
        taskId,
        requestBody,
    }: {
        projectId: string,
        chapterId: string,
        sequenceId: string,
        taskId: string,
        requestBody: StoryboardProductionRequest,
    }): CancelablePromise<ApiResponse_StoryboardTaskRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/projects/{project_id}/directing/chapters/{chapter_id}/sequences/{sequence_id}/storyboards/{task_id}/production',
            path: {
                'project_id': projectId,
                'chapter_id': chapterId,
                'sequence_id': sequenceId,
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
     * Storyboard Basis
     * 读取创建分镜画布前用户可核对的实际依据。
     * @returns ApiResponse_StoryboardBasis_ Successful Response
     * @throws ApiError
     */
    public static directingStoryboardBasis({
        projectId,
        chapterId,
        sequenceId,
    }: {
        projectId: string,
        chapterId: string,
        sequenceId: string,
    }): CancelablePromise<ApiResponse_StoryboardBasis_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/projects/{project_id}/directing/chapters/{chapter_id}/sequences/{sequence_id}/storyboards/basis',
            path: {
                'project_id': projectId,
                'chapter_id': chapterId,
                'sequence_id': sequenceId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Read Canvas Candidate
     * 为共同工作区读取同一目标画布的待应用候选。
     * @returns ApiResponse_StoryboardTaskRead_ Successful Response
     * @throws ApiError
     */
    public static directingStoryboardCandidate({
        projectId,
        chapterId,
        sequenceId,
        canvasId,
        taskId,
    }: {
        projectId: string,
        chapterId: string,
        sequenceId: string,
        canvasId: string,
        taskId?: (string | null),
    }): CancelablePromise<ApiResponse_StoryboardTaskRead_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/projects/{project_id}/directing/chapters/{chapter_id}/sequences/{sequence_id}/canvases/{canvas_id}/storyboards/candidate',
            path: {
                'project_id': projectId,
                'chapter_id': chapterId,
                'sequence_id': sequenceId,
                'canvas_id': canvasId,
            },
            query: {
                'task_id': taskId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Reextract Storyboard
     * 针对既有场次画布创建可核对的重新提取任务。
     * @returns ApiResponse_StoryboardTaskRead_ Successful Response
     * @throws ApiError
     */
    public static directingStoryboardReextract({
        projectId,
        chapterId,
        sequenceId,
        canvasId,
        requestBody,
    }: {
        projectId: string,
        chapterId: string,
        sequenceId: string,
        canvasId: string,
        requestBody: StoryboardReextractRequest,
    }): CancelablePromise<ApiResponse_StoryboardTaskRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/projects/{project_id}/directing/chapters/{chapter_id}/sequences/{sequence_id}/canvases/{canvas_id}/storyboards',
            path: {
                'project_id': projectId,
                'chapter_id': chapterId,
                'sequence_id': sequenceId,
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
     * Retry Storyboard
     * 在同一画布恢复失败任务，原任务及已保存内容保持可查。
     * @returns ApiResponse_StoryboardTaskRead_ Successful Response
     * @throws ApiError
     */
    public static directingStoryboardRetry({
        projectId,
        chapterId,
        sequenceId,
        taskId,
        requestBody,
    }: {
        projectId: string,
        chapterId: string,
        sequenceId: string,
        taskId: string,
        requestBody: StoryboardRetry,
    }): CancelablePromise<ApiResponse_StoryboardTaskRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/projects/{project_id}/directing/chapters/{chapter_id}/sequences/{sequence_id}/storyboards/{task_id}/retry',
            path: {
                'project_id': projectId,
                'chapter_id': chapterId,
                'sequence_id': sequenceId,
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
     * Read Saved Storyboard Check
     * Read the latest explicit check without starting work.
     * @returns ApiResponse_StoryboardTaskRead_ Successful Response
     * @throws ApiError
     */
    public static directingSavedStoryboardCheckGet({
        projectId,
        chapterId,
        sequenceId,
        canvasId,
    }: {
        projectId: string,
        chapterId: string,
        sequenceId: string,
        canvasId: string,
    }): CancelablePromise<ApiResponse_StoryboardTaskRead_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/projects/{project_id}/directing/chapters/{chapter_id}/sequences/{sequence_id}/canvases/{canvas_id}/continuity-check',
            path: {
                'project_id': projectId,
                'chapter_id': chapterId,
                'sequence_id': sequenceId,
                'canvas_id': canvasId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Submit Saved Storyboard Check
     * Review the saved design only after explicit admission.
     * @returns ApiResponse_StoryboardTaskRead_ Successful Response
     * @throws ApiError
     */
    public static directingSavedStoryboardCheckSubmit({
        projectId,
        chapterId,
        sequenceId,
        canvasId,
        requestBody,
    }: {
        projectId: string,
        chapterId: string,
        sequenceId: string,
        canvasId: string,
        requestBody: StoryboardCheckRequest,
    }): CancelablePromise<ApiResponse_StoryboardTaskRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/projects/{project_id}/directing/chapters/{chapter_id}/sequences/{sequence_id}/canvases/{canvas_id}/continuity-check',
            path: {
                'project_id': projectId,
                'chapter_id': chapterId,
                'sequence_id': sequenceId,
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
     * Storyboard Retry Basis
     * 读取重试原画布时实际采用的原文、对象参考和模型。
     * @returns ApiResponse_StoryboardRetryBasis_ Successful Response
     * @throws ApiError
     */
    public static directingStoryboardRetryBasis({
        projectId,
        chapterId,
        sequenceId,
        taskId,
    }: {
        projectId: string,
        chapterId: string,
        sequenceId: string,
        taskId: string,
    }): CancelablePromise<ApiResponse_StoryboardRetryBasis_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/projects/{project_id}/directing/chapters/{chapter_id}/sequences/{sequence_id}/storyboards/{task_id}/retry/basis',
            path: {
                'project_id': projectId,
                'chapter_id': chapterId,
                'sequence_id': sequenceId,
                'task_id': taskId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Read Storyboard
     * 读取当前任务状态、候选和应用基线。
     * @returns ApiResponse_StoryboardTaskRead_ Successful Response
     * @throws ApiError
     */
    public static directingStoryboardGet({
        projectId,
        chapterId,
        sequenceId,
        taskId,
    }: {
        projectId: string,
        chapterId: string,
        sequenceId: string,
        taskId: string,
    }): CancelablePromise<ApiResponse_StoryboardTaskRead_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/projects/{project_id}/directing/chapters/{chapter_id}/sequences/{sequence_id}/storyboards/{task_id}',
            path: {
                'project_id': projectId,
                'chapter_id': chapterId,
                'sequence_id': sequenceId,
                'task_id': taskId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Preview Storyboard Application
     * 核对当前修订的卡片差异及保留影响。
     * @returns ApiResponse_StoryboardDiff_ Successful Response
     * @throws ApiError
     */
    public static directingStoryboardDiff({
        projectId,
        chapterId,
        sequenceId,
        taskId,
        requestBody,
    }: {
        projectId: string,
        chapterId: string,
        sequenceId: string,
        taskId: string,
        requestBody: StoryboardApplication,
    }): CancelablePromise<ApiResponse_StoryboardDiff_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/projects/{project_id}/directing/chapters/{chapter_id}/sequences/{sequence_id}/storyboards/{task_id}/diff',
            path: {
                'project_id': projectId,
                'chapter_id': chapterId,
                'sequence_id': sequenceId,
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
     * Apply Storyboard
     * 明确应用本场候选，原子保存已核对的共同文档。
     * @returns ApiResponse_CanvasRead_ Successful Response
     * @throws ApiError
     */
    public static directingStoryboardApply({
        projectId,
        chapterId,
        sequenceId,
        taskId,
        requestBody,
    }: {
        projectId: string,
        chapterId: string,
        sequenceId: string,
        taskId: string,
        requestBody: StoryboardApplication,
    }): CancelablePromise<ApiResponse_CanvasRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/projects/{project_id}/directing/chapters/{chapter_id}/sequences/{sequence_id}/storyboards/{task_id}/apply',
            path: {
                'project_id': projectId,
                'chapter_id': chapterId,
                'sequence_id': sequenceId,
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
     * Restore Storyboard
     * 在真实应用回执约束下撤销或重做同一批次。
     * @returns ApiResponse_CanvasRead_ Successful Response
     * @throws ApiError
     */
    public static directingStoryboardRestore({
        projectId,
        chapterId,
        sequenceId,
        taskId,
        requestBody,
    }: {
        projectId: string,
        chapterId: string,
        sequenceId: string,
        taskId: string,
        requestBody: StoryboardRestore,
    }): CancelablePromise<ApiResponse_CanvasRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/projects/{project_id}/directing/chapters/{chapter_id}/sequences/{sequence_id}/storyboards/{task_id}/restore',
            path: {
                'project_id': projectId,
                'chapter_id': chapterId,
                'sequence_id': sequenceId,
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
     * Chapter Workbench Management
     * 读取章节工作台管理的轻量摘要。
     * @returns ApiResponse_ChapterWorkbenchManagement_ Successful Response
     * @throws ApiError
     */
    public static directingChapterWorkbenchManagement({
        projectId,
        chapterId,
    }: {
        projectId: string,
        chapterId: string,
    }): CancelablePromise<ApiResponse_ChapterWorkbenchManagement_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/projects/{project_id}/directing/chapters/{chapter_id}/workbench-management',
            path: {
                'project_id': projectId,
                'chapter_id': chapterId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Chapter Overview
     * 返回有序场次的整场计数与已确认采用身份。
     * @returns ApiResponse_ChapterOverview_ Successful Response
     * @throws ApiError
     */
    public static directingChapterOverview({
        projectId,
        chapterId,
    }: {
        projectId: string,
        chapterId: string,
    }): CancelablePromise<ApiResponse_ChapterOverview_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/projects/{project_id}/directing/chapters/{chapter_id}/overview',
            path: {
                'project_id': projectId,
                'chapter_id': chapterId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Chapter History
     * 按需列出历史场次，不参与当前数量与章节组合。
     * @returns ApiResponse_list_SequenceRead__ Successful Response
     * @throws ApiError
     */
    public static directingChapterHistory({
        projectId,
        chapterId,
    }: {
        projectId: string,
        chapterId: string,
    }): CancelablePromise<ApiResponse_list_SequenceRead__> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/projects/{project_id}/directing/chapters/{chapter_id}/history',
            path: {
                'project_id': projectId,
                'chapter_id': chapterId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Division History
     * 分页列出保存版本及未关联的分析记录，不加载所有历史正文。
     * @returns ApiResponse_DivisionHistoryPage_ Successful Response
     * @throws ApiError
     */
    public static directingDivisionHistory({
        projectId,
        chapterId,
        page = 1,
        pageSize = 20,
    }: {
        projectId: string,
        chapterId: string,
        page?: number,
        pageSize?: number,
    }): CancelablePromise<ApiResponse_DivisionHistoryPage_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/projects/{project_id}/directing/chapters/{chapter_id}/division/history',
            path: {
                'project_id': projectId,
                'chapter_id': chapterId,
            },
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
     * Division Version
     * 按需读取保存时的完整快照；查看不切换当前版本。
     * @returns ApiResponse_DivisionVersionDetail_ Successful Response
     * @throws ApiError
     */
    public static directingDivisionVersion({
        projectId,
        chapterId,
        versionId,
    }: {
        projectId: string,
        chapterId: string,
        versionId: string,
    }): CancelablePromise<ApiResponse_DivisionVersionDetail_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/projects/{project_id}/directing/chapters/{chapter_id}/division/versions/{version_id}',
            path: {
                'project_id': projectId,
                'chapter_id': chapterId,
                'version_id': versionId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Division Analysis
     * 展开分析时按需读取业务快照与资料缺失说明。
     * @returns ApiResponse_DivisionAnalysisDetail_ Successful Response
     * @throws ApiError
     */
    public static directingDivisionAnalysis({
        projectId,
        chapterId,
        taskId,
    }: {
        projectId: string,
        chapterId: string,
        taskId: string,
    }): CancelablePromise<ApiResponse_DivisionAnalysisDetail_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/projects/{project_id}/directing/chapters/{chapter_id}/division/analyses/{task_id}',
            path: {
                'project_id': projectId,
                'chapter_id': chapterId,
                'task_id': taskId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Preview Division
     * 校验最终范围和完整集合，返回实际影响及阻塞；不写正式场次。
     * @returns ApiResponse_DivisionPreview_ Successful Response
     * @throws ApiError
     */
    public static directingPreviewDivision({
        projectId,
        chapterId,
        requestBody,
    }: {
        projectId: string,
        chapterId: string,
        requestBody: DivisionDraft,
    }): CancelablePromise<ApiResponse_DivisionPreview_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/projects/{project_id}/directing/chapters/{chapter_id}/division/preview',
            path: {
                'project_id': projectId,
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
     * Save Division
     * 确认预览后原子保存；同请求同内容重试返回回执，不重复创建。
     * @returns ApiResponse_DivisionSaved_ Successful Response
     * @throws ApiError
     */
    public static directingSaveDivision({
        projectId,
        chapterId,
        requestBody,
    }: {
        projectId: string,
        chapterId: string,
        requestBody: DivisionSave,
    }): CancelablePromise<ApiResponse_DivisionSaved_> {
        return __request(OpenAPI, {
            method: 'PUT',
            url: '/api/v1/studio/projects/{project_id}/directing/chapters/{chapter_id}/division',
            path: {
                'project_id': projectId,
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
     * Division Receipt
     * 响应丢失后核对回执；不存在返回 null，不能据此更换请求身份盲目重放。
     * @returns ApiResponse_Union_DivisionSaved__NoneType__ Successful Response
     * @throws ApiError
     */
    public static directingDivisionReceipt({
        projectId,
        chapterId,
        requestId,
    }: {
        projectId: string,
        chapterId: string,
        requestId: string,
    }): CancelablePromise<ApiResponse_Union_DivisionSaved__NoneType__> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/projects/{project_id}/directing/chapters/{chapter_id}/division/receipts/{request_id}',
            path: {
                'project_id': projectId,
                'chapter_id': chapterId,
                'request_id': requestId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Create Sequence
     * 确认非空连续原文为正式场次；与同版本已有场次重叠时返回冲突。
     * @returns ApiResponse_SequenceRead_ Successful Response
     * @throws ApiError
     */
    public static directingCreateSequence({
        projectId,
        chapterId,
        requestBody,
    }: {
        projectId: string,
        chapterId: string,
        requestBody: SequenceCreate,
    }): CancelablePromise<ApiResponse_SequenceRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/projects/{project_id}/directing/chapters/{chapter_id}/sequences',
            path: {
                'project_id': projectId,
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
     * Update Sequence
     * 比较版本修改名称/顺序；仅显式提交 span 才核对来源，新范围不得重叠。
     * @returns ApiResponse_SequenceRead_ Successful Response
     * @throws ApiError
     */
    public static directingUpdateSequence({
        projectId,
        chapterId,
        sequenceId,
        requestBody,
    }: {
        projectId: string,
        chapterId: string,
        sequenceId: string,
        requestBody: SequenceUpdate,
    }): CancelablePromise<ApiResponse_SequenceRead_> {
        return __request(OpenAPI, {
            method: 'PUT',
            url: '/api/v1/studio/projects/{project_id}/directing/chapters/{chapter_id}/sequences/{sequence_id}',
            path: {
                'project_id': projectId,
                'chapter_id': chapterId,
                'sequence_id': sequenceId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Analyze
     * 提交原文划场建议，结果通过通用任务查询。
     * @returns ApiResponse_TaskAccepted_ Successful Response
     * @throws ApiError
     */
    public static directingAnalyzeChapter({
        projectId,
        chapterId,
        requestBody,
    }: {
        projectId: string,
        chapterId: string,
        requestBody: AIRequest,
    }): CancelablePromise<ApiResponse_TaskAccepted_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/projects/{project_id}/directing/chapters/{chapter_id}/analyze',
            path: {
                'project_id': projectId,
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
     * Create Division Task
     * 按确认的原文版本创建划场建议任务。
     * @returns ApiResponse_TaskCreatedRead_ Successful Response
     * @throws ApiError
     */
    public static directingCreateDivisionTask({
        projectId,
        chapterId,
        requestBody,
    }: {
        projectId: string,
        chapterId: string,
        requestBody: DivisionTaskRequest,
    }): CancelablePromise<ApiResponse_TaskCreatedRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/projects/{project_id}/directing/chapters/{chapter_id}/division/tasks',
            path: {
                'project_id': projectId,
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
     * Create Scene Object Extraction Task
     * 提交场次对象提取并返回通用任务回执。
     * @returns ApiResponse_TaskCreatedRead_ Successful Response
     * @throws ApiError
     */
    public static directingCreateSceneObjectExtractionTask({
        projectId,
        chapterId,
        sequenceId,
        requestBody,
    }: {
        projectId: string,
        chapterId: string,
        sequenceId: string,
        requestBody: ObjectExtractionRequest,
    }): CancelablePromise<ApiResponse_TaskCreatedRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/projects/{project_id}/directing/chapters/{chapter_id}/sequences/{sequence_id}/objects/extractions/tasks',
            path: {
                'project_id': projectId,
                'chapter_id': chapterId,
                'sequence_id': sequenceId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Create Saved Storyboard Check Task
     * 冻结当前已保存画布并返回通用任务回执。
     * @returns ApiResponse_TaskCreatedRead_ Successful Response
     * @throws ApiError
     */
    public static directingCreateSavedStoryboardCheckTask({
        projectId,
        chapterId,
        sequenceId,
        canvasId,
        requestBody,
    }: {
        projectId: string,
        chapterId: string,
        sequenceId: string,
        canvasId: string,
        requestBody: StoryboardCheckRequest,
    }): CancelablePromise<ApiResponse_TaskCreatedRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/projects/{project_id}/directing/chapters/{chapter_id}/sequences/{sequence_id}/canvases/{canvas_id}/continuity-check/tasks',
            path: {
                'project_id': projectId,
                'chapter_id': chapterId,
                'sequence_id': sequenceId,
                'canvas_id': canvasId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
}

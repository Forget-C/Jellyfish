/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ApiResponse_bool_ } from '../models/ApiResponse_bool_';
import type { ApiResponse_CanvasAssistantGenerationRead_ } from '../models/ApiResponse_CanvasAssistantGenerationRead_';
import type { ApiResponse_CanvasAssistantHistory_ } from '../models/ApiResponse_CanvasAssistantHistory_';
import type { ApiResponse_CanvasAssistantLayout_ } from '../models/ApiResponse_CanvasAssistantLayout_';
import type { ApiResponse_CanvasAssistantProposalResult_ } from '../models/ApiResponse_CanvasAssistantProposalResult_';
import type { ApiResponse_CanvasAssistantQueueItem_ } from '../models/ApiResponse_CanvasAssistantQueueItem_';
import type { ApiResponse_ChatSessionSnapshot_ } from '../models/ApiResponse_ChatSessionSnapshot_';
import type { ApiResponse_ChatTurnReceipt_ } from '../models/ApiResponse_ChatTurnReceipt_';
import type { ApiResponse_LabChatSnapshot_ } from '../models/ApiResponse_LabChatSnapshot_';
import type { ApiResponse_LabModels_ } from '../models/ApiResponse_LabModels_';
import type { ApiResponse_TextLabRunStatus_ } from '../models/ApiResponse_TextLabRunStatus_';
import type { ApiResponse_Union_list_str___NoneType__ } from '../models/ApiResponse_Union_list_str___NoneType__';
import type { ArtifactAnswer } from '../models/ArtifactAnswer';
import type { CanvasAssistantGenerationApproval } from '../models/CanvasAssistantGenerationApproval';
import type { CanvasAssistantLayoutDecision } from '../models/CanvasAssistantLayoutDecision';
import type { CanvasAssistantMessage } from '../models/CanvasAssistantMessage';
import type { CanvasAssistantProposalDecision } from '../models/CanvasAssistantProposalDecision';
import type { CanvasAssistantQuestionAnswer_Input } from '../models/CanvasAssistantQuestionAnswer_Input';
import type { GenerationSubmitRequest } from '../models/GenerationSubmitRequest';
import type { LabChatCommand } from '../models/LabChatCommand';
import type { LabModels } from '../models/LabModels';
import type { StoryboardAnswer } from '../models/StoryboardAnswer';
import type { TextLabCancelRequest } from '../models/TextLabCancelRequest';
import type { TextLabRunRequest } from '../models/TextLabRunRequest';
import type { CancelablePromise } from '../core/CancelablePromise';
import { OpenAPI } from '../core/OpenAPI';
import { request as __request } from '../core/request';
export class ChatService {
    /**
     * Lab Models
     * @returns ApiResponse_LabModels_ Successful Response
     * @throws ApiError
     */
    public static chatLabModels({
        sessionId,
        requestBody,
        xConversationGeneration,
    }: {
        sessionId: string,
        requestBody: LabModels,
        xConversationGeneration?: number,
    }): CancelablePromise<ApiResponse_LabModels_> {
        return __request(OpenAPI, {
            method: 'PATCH',
            url: '/api/v1/studio/chat/sessions/lab/{session_id}/models',
            path: {
                'session_id': sessionId,
            },
            headers: {
                'X-Conversation-Generation': xConversationGeneration,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Lab Stop
     * @returns ApiResponse_LabChatSnapshot_ Successful Response
     * @throws ApiError
     */
    public static chatLabStop({
        sessionId,
        turnId,
        xConversationGeneration,
    }: {
        sessionId: string,
        turnId: string,
        xConversationGeneration?: number,
    }): CancelablePromise<ApiResponse_LabChatSnapshot_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chat/sessions/lab/{session_id}/turns/{turn_id}/stop',
            path: {
                'session_id': sessionId,
                'turn_id': turnId,
            },
            headers: {
                'X-Conversation-Generation': xConversationGeneration,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Stop Text Trial
     * Cancel a hidden run scoped to its original text trial session.
     * @returns ApiResponse_TextLabRunStatus_ Successful Response
     * @throws ApiError
     */
    public static chatTextStop({
        sessionId,
        taskId,
        requestBody,
    }: {
        sessionId: string,
        taskId: string,
        requestBody: TextLabCancelRequest,
    }): CancelablePromise<ApiResponse_TextLabRunStatus_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chat/sessions/text/{session_id}/turns/{task_id}/stop',
            path: {
                'session_id': sessionId,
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
     * Send Bound Turn
     * Admit a turn in the session identified by the path.
     * @returns ApiResponse_ChatTurnReceipt_ Successful Response
     * @throws ApiError
     */
    public static chatBoundSend({
        kind,
        sessionId,
        requestBody,
        idempotencyKey,
        xConversationGeneration,
    }: {
        kind: 'canvas' | 'chat' | 'text' | 'image' | 'video' | 'storyboard',
        sessionId: string,
        requestBody: (CanvasAssistantMessage | LabChatCommand | TextLabRunRequest | GenerationSubmitRequest),
        idempotencyKey?: (string | null),
        xConversationGeneration?: number,
    }): CancelablePromise<ApiResponse_ChatTurnReceipt_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chat/sessions/{kind}/{session_id}/turns',
            path: {
                'kind': kind,
                'session_id': sessionId,
            },
            headers: {
                'Idempotency-Key': idempotencyKey,
                'X-Conversation-Generation': xConversationGeneration,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                403: `无权重放其他成员发起的轮次`,
                422: `Validation Error`,
            },
        });
    }
    /**
     * Bound Media Receipt
     * Look up an accepted media request without changing its task or event history.
     * @returns ApiResponse_ChatTurnReceipt_ Successful Response
     * @throws ApiError
     */
    public static chatBoundMediaReceipt({
        kind,
        sessionId,
        requestId,
    }: {
        kind: 'canvas' | 'chat' | 'text' | 'image' | 'video' | 'storyboard',
        sessionId: string,
        requestId: string,
    }): CancelablePromise<ApiResponse_ChatTurnReceipt_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/chat/sessions/{kind}/{session_id}/requests/{request_id}',
            path: {
                'kind': kind,
                'session_id': sessionId,
                'request_id': requestId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Answer Bound Turn
     * Admit an answer to a question in the bound session.
     * @returns ApiResponse_ChatTurnReceipt_ Successful Response
     * @throws ApiError
     */
    public static chatBoundAnswer({
        kind,
        sessionId,
        turnId,
        requestBody,
        xConversationGeneration,
    }: {
        kind: 'canvas' | 'chat' | 'text' | 'image' | 'video' | 'storyboard',
        sessionId: string,
        turnId: string,
        requestBody: (CanvasAssistantQuestionAnswer_Input | ArtifactAnswer | StoryboardAnswer),
        xConversationGeneration?: number,
    }): CancelablePromise<ApiResponse_ChatTurnReceipt_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chat/sessions/{kind}/{session_id}/turns/{turn_id}/answer',
            path: {
                'kind': kind,
                'session_id': sessionId,
                'turn_id': turnId,
            },
            headers: {
                'X-Conversation-Generation': xConversationGeneration,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                403: `无权续答其他成员发起的轮次`,
                422: `Validation Error`,
            },
        });
    }
    /**
     * Subscribe Bound
     * Stream committed events from a bound session.
     * @returns string Successful Response
     * @throws ApiError
     */
    public static chatBoundEvents({
        kind,
        sessionId,
        after,
        follow = true,
        lastEventId,
    }: {
        kind: 'canvas' | 'chat' | 'text' | 'image' | 'video' | 'storyboard',
        sessionId: string,
        after?: number,
        follow?: boolean,
        lastEventId?: number,
    }): CancelablePromise<string> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/chat/sessions/{kind}/{session_id}/events',
            path: {
                'kind': kind,
                'session_id': sessionId,
            },
            headers: {
                'last-event-id': lastEventId,
            },
            query: {
                'after': after,
                'follow': follow,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
    /**
     * Bound Snapshot
     * Return the public checkpoint and history for the bound session.
     * @returns ApiResponse_ChatSessionSnapshot_ Successful Response
     * @throws ApiError
     */
    public static chatBoundSnapshot({
        kind,
        sessionId,
        page = 1,
        pageSize = 50,
    }: {
        kind: 'canvas' | 'chat' | 'text' | 'image' | 'video' | 'storyboard',
        sessionId: string,
        page?: number,
        pageSize?: number,
    }): CancelablePromise<ApiResponse_ChatSessionSnapshot_> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/v1/studio/chat/sessions/{kind}/{session_id}/snapshot',
            path: {
                'kind': kind,
                'session_id': sessionId,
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
     * Compact Bound Session
     * Summarize older model history and report whether compaction changed it.
     * @returns ApiResponse_bool_ Successful Response
     * @throws ApiError
     */
    public static chatBoundCompact({
        kind,
        sessionId,
        xConversationGeneration,
    }: {
        kind: 'canvas' | 'chat' | 'text' | 'image' | 'video' | 'storyboard',
        sessionId: string,
        xConversationGeneration?: number,
    }): CancelablePromise<ApiResponse_bool_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chat/sessions/{kind}/{session_id}/compact',
            path: {
                'kind': kind,
                'session_id': sessionId,
            },
            headers: {
                'X-Conversation-Generation': xConversationGeneration,
            },
            errors: {
                409: `会话已变化、压缩未结束、请求待核实或额度不足`,
                422: `Validation Error`,
            },
        });
    }
    /**
     * Reset Bound Session
     * Permanently replace the observed conversation at its bound session address.
     * @returns ApiResponse_ChatSessionSnapshot_ Successful Response
     * @throws ApiError
     */
    public static chatBoundReset({
        kind,
        sessionId,
        xConversationGeneration,
    }: {
        kind: 'canvas' | 'chat' | 'text' | 'image' | 'video' | 'storyboard',
        sessionId: string,
        xConversationGeneration?: number,
    }): CancelablePromise<ApiResponse_ChatSessionSnapshot_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chat/sessions/{kind}/{session_id}/reset',
            path: {
                'kind': kind,
                'session_id': sessionId,
            },
            headers: {
                'X-Conversation-Generation': xConversationGeneration,
            },
            errors: {
                409: `会话已变化或仍有未结束的轮次或任务`,
                422: `Validation Error`,
            },
        });
    }
    /**
     * Canvas Stop Snapshot
     * Confirm the stop together with the new cursor and current assistant state.
     * @returns ApiResponse_CanvasAssistantHistory_ Successful Response
     * @throws ApiError
     */
    public static chatCanvasStopSnapshot({
        canvasId,
        sourceId,
        projectId = '',
        xConversationGeneration,
    }: {
        canvasId: string,
        sourceId: string,
        projectId?: string,
        xConversationGeneration?: number,
    }): CancelablePromise<ApiResponse_CanvasAssistantHistory_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chat/sessions/canvas/{canvas_id}/turns/{source_id}/stop/snapshot',
            path: {
                'canvas_id': canvasId,
                'source_id': sourceId,
            },
            headers: {
                'X-Conversation-Generation': xConversationGeneration,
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
     * Confirmation Receipt
     * 只读核实原审批批次是否已提交，不批准、续跑或重放任何选择。
     * @returns ApiResponse_Union_list_str___NoneType__ Successful Response
     * @throws ApiError
     */
    public static chatCanvasConfirmationReceipt({
        canvasId,
        sourceId,
        requestBody,
        projectId = '',
        xConversationGeneration,
    }: {
        canvasId: string,
        sourceId: string,
        requestBody: CanvasAssistantProposalDecision,
        projectId?: string,
        xConversationGeneration?: number,
    }): CancelablePromise<ApiResponse_Union_list_str___NoneType__> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chat/sessions/canvas/{canvas_id}/confirmation-receipts/{source_id}',
            path: {
                'canvas_id': canvasId,
                'source_id': sourceId,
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
     * Decide Assistant Proposal
     * Approve a saved preview through the existing canvas save transaction, or reject it.
     * @returns ApiResponse_CanvasAssistantProposalResult_ Successful Response
     * @throws ApiError
     */
    public static chatCanvasDecide({
        canvasId,
        sourceId,
        requestBody,
        projectId = '',
        xConversationGeneration,
    }: {
        canvasId: string,
        sourceId: string,
        requestBody: CanvasAssistantProposalDecision,
        projectId?: string,
        xConversationGeneration?: number,
    }): CancelablePromise<ApiResponse_CanvasAssistantProposalResult_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chat/sessions/canvas/{canvas_id}/proposals/{source_id}',
            path: {
                'canvas_id': canvasId,
                'source_id': sourceId,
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
     * Decide Layout
     * Approve a local layout or record the editing browser's result.
     * @returns ApiResponse_CanvasAssistantLayout_ Successful Response
     * @throws ApiError
     */
    public static chatCanvasLayout({
        canvasId,
        sourceId,
        requestBody,
        projectId = '',
        xConversationGeneration,
    }: {
        canvasId: string,
        sourceId: string,
        requestBody: CanvasAssistantLayoutDecision,
        projectId?: string,
        xConversationGeneration?: number,
    }): CancelablePromise<ApiResponse_CanvasAssistantLayout_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chat/sessions/canvas/{canvas_id}/layout/{source_id}',
            path: {
                'canvas_id': canvasId,
                'source_id': sourceId,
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
     * Reapprove Canvas Generation
     * Accept the exact changed generation input without resubmitting earlier versions.
     * @returns ApiResponse_CanvasAssistantGenerationRead_ Successful Response
     * @throws ApiError
     */
    public static chatCanvasGeneration({
        canvasId,
        sourceId,
        requestBody,
        projectId = '',
        xConversationGeneration,
    }: {
        canvasId: string,
        sourceId: string,
        requestBody: CanvasAssistantGenerationApproval,
        projectId?: string,
        xConversationGeneration?: number,
    }): CancelablePromise<ApiResponse_CanvasAssistantGenerationRead_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chat/sessions/canvas/{canvas_id}/generations/{source_id}/approval',
            path: {
                'canvas_id': canvasId,
                'source_id': sourceId,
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
     * Enqueue Canvas Message
     * 明确指定下一轮处理，普通发送和续答仍使用原入口。
     * @returns ApiResponse_CanvasAssistantQueueItem_ Successful Response
     * @throws ApiError
     */
    public static chatCanvasEnqueue({
        canvasId,
        requestBody,
        projectId = '',
        xConversationGeneration,
    }: {
        canvasId: string,
        requestBody: CanvasAssistantMessage,
        projectId?: string,
        xConversationGeneration?: number,
    }): CancelablePromise<ApiResponse_CanvasAssistantQueueItem_> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/v1/studio/chat/sessions/canvas/{canvas_id}/queue',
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
     * Remove Canvas Message
     * 仅原发起人可在受理为轮次前撤回。
     * @returns ApiResponse_CanvasAssistantQueueItem_ Successful Response
     * @throws ApiError
     */
    public static chatCanvasRemoveQueued({
        canvasId,
        requestId,
        projectId = '',
        xConversationGeneration,
    }: {
        canvasId: string,
        requestId: string,
        projectId?: string,
        xConversationGeneration?: number,
    }): CancelablePromise<ApiResponse_CanvasAssistantQueueItem_> {
        return __request(OpenAPI, {
            method: 'DELETE',
            url: '/api/v1/studio/chat/sessions/canvas/{canvas_id}/queue/{request_id}',
            path: {
                'canvas_id': canvasId,
                'request_id': requestId,
            },
            headers: {
                'X-Conversation-Generation': xConversationGeneration,
            },
            query: {
                'project_id': projectId,
            },
            errors: {
                422: `Validation Error`,
            },
        });
    }
}

/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CanvasAssistantCardReference } from './CanvasAssistantCardReference';
import type { CanvasAssistantConfirmationQuestion } from './CanvasAssistantConfirmationQuestion';
import type { CanvasAssistantConflictRetry } from './CanvasAssistantConflictRetry';
import type { CanvasAssistantDraftContext } from './CanvasAssistantDraftContext';
import type { CanvasAssistantFieldRevision } from './CanvasAssistantFieldRevision';
import type { CanvasAssistantRetry } from './CanvasAssistantRetry';
/**
 * Original immutable command available to retry after reconnecting.
 */
export type CanvasAssistantPendingRequest = {
    request_id: string;
    text: string;
    retry?: (CanvasAssistantRetry | null);
    stream_reply?: boolean;
    context?: (CanvasAssistantDraftContext | null);
    submit_preview_id?: (string | null);
    revises?: (string | null);
    revises_field?: (CanvasAssistantFieldRevision | null);
    revises_group_id?: (string | null);
    revises_card_id?: (string | null);
    repairs?: (string | null);
    conflict_retry?: (CanvasAssistantConflictRetry | null);
    confirmation_question?: (CanvasAssistantConfirmationQuestion | null);
    confirmation_feedback?: (CanvasAssistantConfirmationQuestion | null);
    canvas_references?: Array<CanvasAssistantCardReference>;
    attachment_file_ids?: Array<string>;
    /**
     * Subset of this message’s attachments the creator permits a footage reviewer to receive.
     */
    review_attachment_file_ids?: Array<string>;
};

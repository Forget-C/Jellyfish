/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CanvasAssistantGenerationDifference } from './CanvasAssistantGenerationDifference';
import type { CanvasAssistantGenerationReview } from './CanvasAssistantGenerationReview';
import type { CanvasAssistantGenerationVersion } from './CanvasAssistantGenerationVersion';
/**
 * Generation proceeds independently of the composing assistant model.
 */
export type CanvasAssistantGenerationRead = {
    card_id: string;
    requested_count: number;
    state: 'waiting_approval' | 'queued' | 'running' | 'completed' | 'failed' | 'rejected' | 'stopped' | 'reapproval_required';
    error?: (string | null);
    versions?: Array<CanvasAssistantGenerationVersion>;
    review?: (CanvasAssistantGenerationReview | null);
    changed_input?: (CanvasAssistantGenerationDifference | null);
    omitted_references?: Array<string>;
    omitted_parameters?: Array<string>;
};


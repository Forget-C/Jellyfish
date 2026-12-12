/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CanvasAssistantProposalIssue } from './CanvasAssistantProposalIssue';
import type { CanvasAssistantReadOnlyPreview } from './CanvasAssistantReadOnlyPreview';
/**
 * One creative decision requested by a paused assistant turn.
 */
export type CanvasAssistantQuestion = {
    id: string;
    text: string;
    card_selection?: boolean;
    options: Array<string>;
    continuation?: ('same_turn' | 'new_turn' | null);
    preview?: (CanvasAssistantReadOnlyPreview | null);
    proposal_issues?: (Array<CanvasAssistantProposalIssue> | null);
};


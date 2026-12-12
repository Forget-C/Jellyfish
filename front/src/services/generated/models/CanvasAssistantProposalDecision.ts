/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CanvasAssistantConfirmationChoice } from './CanvasAssistantConfirmationChoice';
import type { CanvasAssistantConflictConfirmationChoice } from './CanvasAssistantConflictConfirmationChoice';
import type { CanvasAssistantVersionConfirmationChoice } from './CanvasAssistantVersionConfirmationChoice';
/**
 * Decide on a stored proposal at the editor's current saved revision.
 */
export type CanvasAssistantProposalDecision = {
    action: 'approve' | 'reject' | 'keep_current' | 'resolve_conflicts' | 'repreview_conflicts' | 'approve_conflict_versions';
    expected_revision: number;
    decision_id?: (string | null);
    group_ids?: (Array<string> | null);
    approval_mode?: 'manual' | 'automatic';
    approve_layout?: boolean;
    review_card_id?: (string | null);
    confirmation_text?: (string | null);
    confirmation_choices?: (Array<CanvasAssistantConfirmationChoice> | null);
    confirmation_version_choices?: (Array<CanvasAssistantVersionConfirmationChoice> | null);
    conflict_choices?: (Array<CanvasAssistantConflictConfirmationChoice> | null);
};


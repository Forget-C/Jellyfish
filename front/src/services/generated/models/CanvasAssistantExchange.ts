/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CanvasAssistantApprovalAudit } from './CanvasAssistantApprovalAudit';
import type { CanvasAssistantAttachment } from './CanvasAssistantAttachment';
import type { CanvasAssistantCardReference } from './CanvasAssistantCardReference';
import type { CanvasAssistantConfirmationIssue } from './CanvasAssistantConfirmationIssue';
import type { CanvasAssistantConfirmationOutcome } from './CanvasAssistantConfirmationOutcome';
import type { CanvasAssistantConflictRetry } from './CanvasAssistantConflictRetry';
import type { CanvasAssistantFieldRevision } from './CanvasAssistantFieldRevision';
import type { CanvasAssistantGenerationRead } from './CanvasAssistantGenerationRead';
import type { CanvasAssistantInstruction } from './CanvasAssistantInstruction';
import type { CanvasAssistantLayout } from './CanvasAssistantLayout';
import type { CanvasAssistantOperation } from './CanvasAssistantOperation';
import type { CanvasAssistantProgress } from './CanvasAssistantProgress';
import type { CanvasAssistantProposal } from './CanvasAssistantProposal';
import type { CanvasAssistantProposalIssue } from './CanvasAssistantProposalIssue';
import type { CanvasAssistantQuestion } from './CanvasAssistantQuestion';
import type { CanvasAssistantQuestionAnswer_Output } from './CanvasAssistantQuestionAnswer_Output';
import type { CanvasAssistantReadCard } from './CanvasAssistantReadCard';
import type { CanvasAssistantReadContext } from './CanvasAssistantReadContext';
import type { CanvasAssistantReadOnlyPreview } from './CanvasAssistantReadOnlyPreview';
import type { CanvasAssistantRetry } from './CanvasAssistantRetry';
import type { CanvasAssistantSkillLoad } from './CanvasAssistantSkillLoad';
import type { CanvasAssistantSkillUse } from './CanvasAssistantSkillUse';
import type { CanvasAssistantSubtask } from './CanvasAssistantSubtask';
import type { ChatToolCall } from './ChatToolCall';
/**
 * A completed turn in the order visible to the user.
 */
export type CanvasAssistantExchange = {
    duplicate_call_id?: (string | null);
    request_id: string;
    retry?: (CanvasAssistantRetry | null);
    operation?: (CanvasAssistantOperation | null);
    continued_turn_id?: (string | null);
    text: string;
    context?: (CanvasAssistantReadContext | null);
    attachments?: (Array<CanvasAssistantAttachment> | null);
    canvas_references?: (Array<CanvasAssistantCardReference> | null);
    sequence: number;
    model_id: string;
    reply: string;
    revises_group_id?: (string | null);
    confirmation_feedback_intent?: ('answer' | 'clarify' | 'revise' | null);
    confirmation_submission?: boolean;
    confirmation_source_id?: (string | null);
    confirmation_outcomes?: Array<CanvasAssistantConfirmationOutcome>;
    confirmation_child?: boolean;
    conflict_preview_versions?: Array<string>;
    confirmation_issues?: Array<CanvasAssistantConfirmationIssue>;
    proposal?: (CanvasAssistantProposal | null);
    preview?: (CanvasAssistantReadOnlyPreview | null);
    submitted_preview_id?: (string | null);
    proposal_issues?: (Array<CanvasAssistantProposalIssue> | null);
    revises?: (string | null);
    revises_field?: (CanvasAssistantFieldRevision | null);
    revises_card_id?: (string | null);
    repairs?: (string | null);
    conflict_retry?: (CanvasAssistantConflictRetry | null);
    skills?: (Array<CanvasAssistantSkillUse> | null);
    skill_loads?: Array<CanvasAssistantSkillLoad>;
    subtasks?: (Array<CanvasAssistantSubtask> | null);
    automatic_approval?: boolean;
    approval_audit?: (Array<CanvasAssistantApprovalAudit> | null);
    generation?: (CanvasAssistantGenerationRead | null);
    stopped?: boolean;
    tool_calls?: Array<ChatToolCall>;
    read_cards?: Array<CanvasAssistantReadCard>;
    progress?: (CanvasAssistantProgress | null);
    error_code?: (string | null);
    layout?: (CanvasAssistantLayout | null);
    question?: (CanvasAssistantQuestion | null);
    question_answers?: (Array<CanvasAssistantQuestionAnswer_Output> | null);
    instructions?: (Array<CanvasAssistantInstruction> | null);
};

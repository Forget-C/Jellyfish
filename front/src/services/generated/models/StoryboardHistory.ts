/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ChatToolCall } from './ChatToolCall';
import type { StoryboardDialogueMessage } from './StoryboardDialogueMessage';
import type { StoryboardFailureEvidence } from './StoryboardFailureEvidence';
import type { StoryboardQuestion } from './StoryboardQuestion';
/**
 * Current question and committed messages in task order.
 */
export type StoryboardHistory = {
    pending_question: (StoryboardQuestion | null);
    messages: Array<StoryboardDialogueMessage>;
    tool_calls: Array<ChatToolCall>;
    failure?: (StoryboardFailureEvidence | null);
    failed_suggestion?: ('regenerate' | 'closed' | null);
};


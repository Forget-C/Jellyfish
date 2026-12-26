/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { StoryboardQuestion } from './StoryboardQuestion';
/**
 * One committed result or creator decision displayed in a chat bubble.
 */
export type StoryboardDialogueMessage = {
    id: string;
    role: 'user' | 'assistant';
    text: string;
    question_id?: (string | null);
    question_resolved?: (boolean | null);
    answered_question?: (StoryboardQuestion | null);
    result_details?: Array<string>;
};


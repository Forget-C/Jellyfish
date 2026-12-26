/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { StoryboardDecisionAnswer } from './StoryboardDecisionAnswer';
/**
 * 与所见问题集合一起核对，全部受理或全部拒绝。
 */
export type StoryboardAnswer = {
    question_id: string;
    draft_revision: string;
    action: 'agree' | 'reject' | 'opinion';
    opinion?: (string | null);
    feedback_id?: (string | null);
    alternative?: (number | null);
    independent?: Array<StoryboardDecisionAnswer>;
};


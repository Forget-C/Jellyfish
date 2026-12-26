/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { StoryboardDecisionCard } from './StoryboardDecisionCard';
/**
 * 同一修订中可独立提交的其他取舍。
 */
export type StoryboardQuestion = {
    id: string;
    draft_revision: string;
    question: string;
    impact: string;
    suggestion: string;
    shot_ids: Array<string>;
    evidence?: string;
    alternatives?: Array<string>;
    independent?: Array<StoryboardDecisionCard>;
};


/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { EvidenceFact } from './EvidenceFact';
import type { ReviewReceipt } from './ReviewReceipt';
import type { StoryIdentity } from './StoryIdentity';
import type { StoryRelation } from './StoryRelation';
/**
 * Return each original receipt once even if it supports multiple facts.
 */
export type EvidenceReport = {
    project_id: string;
    subject_id: string;
    items: Array<EvidenceFact>;
    decisions: Array<(StoryIdentity | StoryRelation)>;
    distinctions?: Array<ReviewReceipt>;
    history?: Array<ReviewReceipt>;
};

/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { SplitPreview } from './SplitPreview';
import type { StoryIdentity } from './StoryIdentity';
import type { StoryRelation } from './StoryRelation';
/**
 * Unassigned items stay in this snapshot outside the current formal graph.
 */
export type SplitReceipt = {
    project_id: string;
    request_id: string;
    plan: SplitPreview;
    results: Array<StoryIdentity>;
    relations: Array<StoryRelation>;
    assignments: Record<string, (string | null)>;
};


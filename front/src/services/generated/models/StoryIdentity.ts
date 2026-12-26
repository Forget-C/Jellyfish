/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { StoryFact } from './StoryFact';
import type { StoryRole } from './StoryRole';
/**
 * The receipt also serves as the detail read model.
 */
export type StoryIdentity = {
    project_id: string;
    id: string;
    revision: number;
    request_id: string;
    attributes: Record<string, (string | Array<string> | null)>;
    facts: Array<StoryFact>;
    dispositions?: Record<string, string>;
    statements?: Record<string, Array<'affirmed' | 'denied' | 'disputed'>>;
    roles?: Array<StoryRole>;
    merged_into?: (string | null);
    removed?: boolean;
};


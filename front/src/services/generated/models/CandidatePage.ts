/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { StoryFact } from './StoryFact';
import type { StoryIdentity } from './StoryIdentity';
/**
 * Each hit list refers to the identity at the same position.
 */
export type CandidatePage = {
    items?: Array<StoryIdentity>;
    hits?: Array<Array<StoryFact>>;
    status?: 'complete' | 'more' | 'limited' | 'no_match';
    next_cursor?: (string | null);
    previous_cursor?: (string | null);
};

/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { StoryRelation } from './StoryRelation';
/**
 * Current facts visible from this identity.
 */
export type DirectRelations = {
    items: Array<StoryRelation>;
    time_status: Record<string, 'match' | 'disjoint' | 'unknown'>;
    roles: Record<string, Array<string>>;
    names: Record<string, string>;
    status: 'complete' | 'no_match' | 'more' | 'limited';
    basis: string;
    next_cursor?: (string | null);
};

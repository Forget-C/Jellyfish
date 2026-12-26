/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { StoryIdentity } from './StoryIdentity';
import type { StoryRelation } from './StoryRelation';
/**
 * A linked decision set is selectable only as a whole.
 */
export type UndoItem = {
    id: string;
    status: 'ready' | 'choice' | 'blocked';
    reason: string;
    originals: Array<StoryRelation>;
    current: Array<StoryRelation>;
    identities: Array<StoryIdentity>;
    results: Array<StoryIdentity>;
};


/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { EvidenceFact } from './EvidenceFact';
import type { RelationEdit } from './RelationEdit';
import type { StoryRelation } from './StoryRelation';
/**
 * Immutable sources remain available for earlier decisions.
 */
export type RelationImpact = {
    before: StoryRelation;
    after: RelationEdit;
    facts: Array<EvidenceFact>;
    endpoints: Record<string, string>;
};

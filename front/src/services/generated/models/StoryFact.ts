/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AliasCondition } from './AliasCondition';
/**
 * A manual decision can independently support several atomic facts.
 */
export type StoryFact = {
    id: string;
    field: string;
    value: (string | null);
    condition?: (AliasCondition | null);
    decision_id: string;
    sources?: Array<string>;
    statement?: 'affirmed' | 'denied' | 'disputed';
    origin?: 'manual' | 'chapter';
    confirmation?: string;
    validity?: 'valid' | 'pending';
};


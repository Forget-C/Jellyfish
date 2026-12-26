/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { DecisionRef } from './DecisionRef';
/**
 * Snapshot of the outcome, including any existing review guard.
 */
export type SourceReceipt = {
    request_id: string;
    fact_id: string;
    source: DecisionRef;
    withdrawn: boolean;
    expected_count: number;
    kind: 'identity' | 'relation';
    subject_id: string;
    pending: boolean;
    blocked: boolean;
};


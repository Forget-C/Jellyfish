/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { DecisionRef } from './DecisionRef';
/**
 * Only explicit original decisions can support or oppose a fact.
 */
export type EvidenceWrite = {
    stance: 'support' | 'against';
    sources: Array<DecisionRef>;
    request_id: string;
    fact_id: string;
};

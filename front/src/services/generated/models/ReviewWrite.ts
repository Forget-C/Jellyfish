/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * A human assessment of one saved value. Speech alone never establishes a fact.
 */
export type ReviewWrite = {
    request_id: string;
    fact_id: string;
    expected_count: number;
    action: 'dialogue' | 'retelling' | 'doubt' | 'conflict' | 'keep' | 'revise' | 'phase' | 'defer' | 'exclude' | 'independent' | 'distinct' | 'revoke';
    reason: string;
    scope: string;
    peer_id?: (string | null);
};

/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AliasCondition } from './AliasCondition';
import type { EvidenceGroup } from './EvidenceGroup';
import type { ReviewReceipt } from './ReviewReceipt';
/**
 * A single value with its original and supplementary groups.
 */
export type EvidenceFact = {
    id: string;
    field: string;
    value: (string | null);
    condition?: (AliasCondition | null);
    decision_id: string;
    sources?: Array<string>;
    statement?: 'affirmed' | 'denied' | 'disputed';
    origin?: string;
    confirmation?: string;
    validity?: string;
    scope: string;
    groups: Array<EvidenceGroup>;
    reviews?: Array<ReviewReceipt>;
    blocked?: boolean;
};

/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AliasCondition } from './AliasCondition';
import type { DecisionRef } from './DecisionRef';
import type { EvidenceGroup } from './EvidenceGroup';
import type { ReviewReceipt } from './ReviewReceipt';
import type { SourceReceipt } from './SourceReceipt';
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
    origin?: 'manual' | 'chapter';
    confirmation?: string;
    validity?: 'valid' | 'pending';
    scope: string;
    groups: Array<EvidenceGroup>;
    changes?: Array<SourceReceipt>;
    withdrawn?: Array<DecisionRef>;
    pending?: boolean;
    reviews?: Array<ReviewReceipt>;
    blocked?: boolean;
};

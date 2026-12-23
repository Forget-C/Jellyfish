/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { DecisionRef } from './DecisionRef';
/**
 * Every material in a group is necessary for the same stance.
 */
export type EvidenceGroup = {
    stance: 'support' | 'against';
    sources: Array<DecisionRef>;
};

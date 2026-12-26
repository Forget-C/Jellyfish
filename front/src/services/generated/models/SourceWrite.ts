/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { DecisionRef } from './DecisionRef';
/**
 * Change a citation only while the same fact and source history are current.
 */
export type SourceWrite = {
    request_id: string;
    fact_id: string;
    source: DecisionRef;
    withdrawn: boolean;
    expected_count: number;
};


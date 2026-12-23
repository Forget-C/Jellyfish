/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { NeighborSide } from './NeighborSide';
/**
 * Inspect at most scan_limit relations per side and as many pairs in total.
 */
export type NeighborQuery = {
    left: NeighborSide;
    right: NeighborSide;
    simultaneous?: boolean;
    year_from?: (number | null);
    year_to?: (number | null);
    cursor?: (string | null);
    limit?: number;
    scan_limit?: number;
};

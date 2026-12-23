/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { PathStep } from './PathStep';
/**
 * One whole pair. Only match proves a simultaneous association.
 */
export type CommonNeighbor = {
    neighbor: string;
    left: PathStep;
    right: PathStep;
    time_status: 'historical' | 'match' | 'disjoint' | 'unknown';
    year_from?: (number | null);
    year_to?: (number | null);
};

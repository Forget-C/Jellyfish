/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * Apply one set of directional filters at each hop.
 */
export type PathQuery = {
    identity: string;
    peer: string;
    category?: (string | null);
    semantic?: (string | null);
    direction?: 'both' | 'forward' | 'reverse';
    simultaneous?: boolean;
    year_from?: (number | null);
    year_to?: (number | null);
    hops?: number;
    limit?: number;
    node_limit?: number;
    scan_limit?: number;
};

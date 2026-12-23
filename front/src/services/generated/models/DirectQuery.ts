/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * Filters are conjunctive, with direction relative to identity.
 */
export type DirectQuery = {
    identity: string;
    cursor?: (string | null);
    year_from?: (number | null);
    year_to?: (number | null);
    peer?: (string | null);
    category?: (string | null);
    semantic?: (string | null);
    direction?: 'both' | 'forward' | 'reverse';
    limit?: number;
    scan_limit?: number;
};

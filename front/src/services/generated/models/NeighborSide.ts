/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * Direction is relative to this side's starting identity.
 */
export type NeighborSide = {
    identity: string;
    semantic?: (string | null);
    category?: (string | null);
    direction?: 'both' | 'forward' | 'reverse';
    position?: (string | null);
    condition?: (string | null);
    scope?: (string | null);
};

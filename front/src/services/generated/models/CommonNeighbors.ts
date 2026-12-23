/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CommonNeighbor } from './CommonNeighbor';
export type CommonNeighbors = {
    items: Array<CommonNeighbor>;
    names: Record<string, string>;
    basis: string;
    status: 'no_match' | 'complete' | 'more' | 'limited';
    reason?: ('relations' | 'pairs' | null);
    next_cursor?: (string | null);
};

/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * Indices address the ordered names, including the one retaining the original number.
 */
export type SplitCommand = {
    identity_id: string;
    request_id: string;
    basis: string;
    names: Array<string>;
    retain: number;
    assignments: Record<string, (number | null)>;
};


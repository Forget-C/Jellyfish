/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * Request IDs are unique within a project and decision family.
 */
export type DecisionRef = {
    kind: 'identity' | 'relation' | 'chapter' | 'setting';
    request_id: string;
};

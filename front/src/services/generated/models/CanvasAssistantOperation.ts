/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * Request accounting at the end of this turn, including linked predecessors.
 */
export type CanvasAssistantOperation = {
    id: string;
    settled_requests: number;
    reserved_requests: number;
    remaining_requests: number;
};

/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * Start a new turn. Duplicate billing consent covers only the specified source call.
 */
export type CanvasAssistantRetry = {
    source_request_id: string;
    mode: 'linked' | 'changed_basis' | 'independent';
    accept_duplicate_call_id?: (string | null);
};

/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * Public timing and result for a single load of product skill guidance.
 */
export type CanvasAssistantSkillLoad = {
    id: string;
    name: string;
    version?: (string | null);
    state: 'completed' | 'failed';
    started_at: string;
    duration_ms: number;
};


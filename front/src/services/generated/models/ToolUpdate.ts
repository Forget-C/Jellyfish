/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ExperimentMessageRead } from './ExperimentMessageRead';
export type ToolUpdate = {
    tool_call_id: string;
    tool: string;
    state: 'started' | 'paused' | 'completed' | 'failed' | 'unconfirmed';
    active_since?: (string | null);
    started_at?: (string | null);
    duration_ms?: (number | null);
    parameters?: (Record<string, any> | null);
    model_id?: (string | null);
    error?: (string | null);
    message?: (ExperimentMessageRead | null);
};


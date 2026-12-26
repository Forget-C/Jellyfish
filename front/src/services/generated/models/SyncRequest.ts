/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { SourceSpan } from './SourceSpan';
export type SyncRequest = {
    request_id: string;
    version: string;
    redivide?: boolean;
    reviewed?: Record<string, SourceSpan>;
    choices: Record<string, Record<string, 'follow' | 'adapt'>>;
};


/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 按来源拆开实收、估算及未收到回执的请求。
 */
export type StageUsage = {
    requests?: number;
    tools?: number;
    corrections?: number;
    elapsed_ms?: number;
    input_tokens?: number;
    output_tokens?: number;
    estimated_input?: number;
    estimated_output?: number;
    cached_tokens?: (number | null);
    unavailable?: number;
};


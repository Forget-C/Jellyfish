/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 视频 operation 的可执行参数，不承载媒体 URL 或业务目标。
 */
export type VideoGenerationOperationInput = {
    kind?: string;
    ratio: (string | null);
    seconds?: (number | null);
    resolution?: (string | null);
    audio?: (boolean | null);
    seed?: (number | null);
};


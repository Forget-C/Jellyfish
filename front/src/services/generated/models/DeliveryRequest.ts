/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 不接受调用方提供的画布文档或候选正文。
 */
export type DeliveryRequest = {
    revision: number;
    task_ids: Array<string>;
    defer?: boolean;
    canvas_id?: (string | null);
    discard_edits_version?: (number | null);
    discard_candidate_edits?: Array<string>;
};

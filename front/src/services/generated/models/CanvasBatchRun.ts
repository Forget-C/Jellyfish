/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 核对指定顺序的材料摘要，拒绝重复选择。
 */
export type CanvasBatchRun = {
    request_id?: (string | null);
    stage: 'pre' | 'post';
    check_model_id?: (string | null);
    keys: Array<string>;
    expected_calls: number;
};

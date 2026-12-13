/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 核对指定顺序的材料摘要，拒绝重复选择。
 */
export type CanvasBatchRun = {
    request_id: string;
    stage: 'pre' | 'post';
    quality?: ('artifacts' | 'continuity' | 'motion' | 'consistency' | null);
    check_model_id?: (string | null);
    keys: Array<string>;
    version_keys?: Array<string>;
    item_ids?: Record<string, string>;
    expected_calls: number;
};

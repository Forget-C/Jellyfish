/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 重放必须保留原始请求身份及预检凭据。
 */
export type CanvasRunSubmit = {
    request_id: string;
    preview_token: string;
    acknowledge_duplicate_charge_for_task_id?: (string | null);
};

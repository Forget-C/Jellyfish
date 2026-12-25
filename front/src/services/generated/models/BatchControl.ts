/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 提交看到的任务版本，避免旧窗口撤销后来的停止操作。
 */
export type BatchControl = {
    batch_id: string;
    revisions: Record<string, number>;
    pause: boolean;
};

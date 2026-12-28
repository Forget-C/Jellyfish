/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 用户发起取消时可附带简短原因。
 */
export type TaskCancelRequest = {
    /**
     * 只撤回尚未启动的排队任务，已启动返回 409，终态沿用原回执
     */
    queued_only?: boolean;
    reason?: (string | null);
};


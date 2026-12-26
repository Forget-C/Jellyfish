/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 按稳定位置列出保留、留待核对及不可用的引用。
 */
export type PlanSyncResult = {
    retained?: Array<string>;
    review?: Array<string>;
    unavailable?: Array<string>;
    active_tasks?: number;
    /**
     * 本人专业任务的原依据、用量和换稿影响
     */
    task_impacts?: Array<string>;
};

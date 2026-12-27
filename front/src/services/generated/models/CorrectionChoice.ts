/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 按任务回执共同处理已展示的局部修正。
 */
export type CorrectionChoice = {
    task_ids: Array<string>;
    action: 'adopt' | 'reject' | 'defer';
    reason?: string;
};

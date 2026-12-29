/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 同一文件在一项获准查看的任务中的输入或输出，仅反映任务依赖。
 */
export type FileTaskLocation = {
    task_id: string;
    role: 'input' | 'output';
    state: 'queued' | 'running' | 'pending' | 'unknown' | 'recoverable' | 'history';
};

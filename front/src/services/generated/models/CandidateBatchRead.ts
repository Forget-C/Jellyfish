/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { TaskStatus } from './TaskStatus';
/**
 * 保留首项回执，另按确认顺序返回每张图的独立统一任务。
 */
export type CandidateBatchRead = {
    task_id: string;
    status: TaskStatus;
    reused?: boolean;
    task_ids: Array<string>;
};

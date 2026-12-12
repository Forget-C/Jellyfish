/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { TaskStatus } from './TaskStatus';
/**
 * 业务任务创建的统一回执。
 */
export type TaskCreatedRead = {
    task_id: string;
    status: TaskStatus;
    reused?: boolean;
};


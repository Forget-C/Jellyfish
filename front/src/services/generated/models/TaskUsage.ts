/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { StageUsage } from './StageUsage';
/**
 * 章节任务执行回执。
 */
export type TaskUsage = {
    provider: string;
    model: string;
    elapsed_ms: number;
    stages: Record<string, StageUsage>;
    plan?: (StageUsage | null);
};


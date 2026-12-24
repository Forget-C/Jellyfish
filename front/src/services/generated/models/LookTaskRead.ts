/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AssetViewAngle } from './AssetViewAngle';
/**
 * 套别下可恢复的任务进度。
 */
export type LookTaskRead = {
    task_id: string;
    view_angle: AssetViewAngle;
    status: string;
    error?: (string | null);
};

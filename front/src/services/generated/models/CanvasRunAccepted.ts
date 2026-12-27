/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CanvasRunProduction } from './CanvasRunProduction';
/**
 * 与运行及 Task 原子持久化的受理回执。
 */
export type CanvasRunAccepted = {
    request_id: string;
    canvas_id: string;
    run_id: string;
    task_ids: Array<string>;
    card_id?: (string | null);
    production?: (CanvasRunProduction | null);
};

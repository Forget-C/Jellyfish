/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { DeletionImpact } from './DeletionImpact';
import type { PairedCanvasLoss } from './PairedCanvasLoss';
import type { PlanLoss } from './PlanLoss';
import type { PlanTaskLoss } from './PlanTaskLoss';
/**
 * 提交时重新核对章稿及受影响的依据组。
 */
export type DeletionPreview = {
    token: string;
    items: Array<DeletionImpact>;
    plans?: Array<PlanLoss>;
    canvases?: Array<PairedCanvasLoss>;
    canvas_plans?: Record<string, string>;
    shared_files?: Array<string>;
    chapter_tasks?: Array<PlanTaskLoss>;
    history_count?: number;
    script_scenes?: number;
};

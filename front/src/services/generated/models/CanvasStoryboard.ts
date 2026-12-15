/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CanvasStoryboardObject } from './CanvasStoryboardObject';
import type { CanvasStoryboardOrigin } from './CanvasStoryboardOrigin';
import type { CanvasStoryboardScene } from './CanvasStoryboardScene';
import type { CanvasStoryboardShot } from './CanvasStoryboardShot';
import type { CanvasVisualContinuity } from './CanvasVisualContinuity';
/**
 * 由工作台建立的分镜采用范围和溯源索引。
 */
export type CanvasStoryboard = {
    task_id: (string | null);
    mode: 'complete' | 'faithful';
    source_version: string;
    origins: Record<string, CanvasStoryboardOrigin>;
    objects: Array<CanvasStoryboardObject>;
    shots: Array<CanvasStoryboardShot>;
    source_notes?: Array<Record<string, any>>;
    effective_notes?: Array<Record<string, any>>;
    scenes?: Array<CanvasStoryboardScene>;
    continuity_check_task_id?: (string | null);
    visual_continuity?: Record<string, CanvasVisualContinuity>;
};

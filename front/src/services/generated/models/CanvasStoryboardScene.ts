/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { SceneContinuity } from './SceneContinuity';
/**
 * 场次卡及其在整章原文和分镜中的范围。
 */
export type CanvasStoryboardScene = {
    scene_id: string;
    card_id: string;
    title: string;
    start: number;
    end: number;
    task_id: (string | null);
    shot_ids: Array<string>;
    design_requirements?: Record<string, string>;
    shooting_notes?: Array<Record<string, any>>;
    source_explanations?: Array<Record<string, any>>;
    grouping_sources?: Array<Record<string, any>>;
    continuity?: (SceneContinuity | null);
};

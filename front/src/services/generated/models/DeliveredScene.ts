/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { DeliveredShot } from './DeliveredShot';
import type { SceneContinuity } from './SceneContinuity';
/**
 * 实际交付的任务与原稿对应，独立于后续画布编辑。
 */
export type DeliveredScene = {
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
    model_name: (string | null);
    shots: Array<DeliveredShot>;
    chapter_clues: Array<Record<string, any>>;
    related_scenes: Array<Record<string, any>>;
};

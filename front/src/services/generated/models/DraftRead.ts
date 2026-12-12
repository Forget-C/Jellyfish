/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { DraftScene } from './DraftScene';
import type { DraftShootingNote } from './DraftShootingNote';
import type { ObjectConflict } from './ObjectConflict';
import type { SceneContext } from './SceneContext';
import type { SceneRun } from './SceneRun';
import type { TemporaryInputs } from './TemporaryInputs';
/**
 * 本次流程采用的整章正文与场次范围。
 */
export type DraftRead = {
    revision: number;
    source_version: string;
    name: string;
    scenes: Array<DraftScene>;
    stage: 'division' | 'configure';
    id: string;
    raw_text: string;
    canvas_id?: (string | null);
    delivering?: boolean;
    verifying_delivery?: boolean;
    delivery_failed?: boolean;
    delivered?: boolean;
    delivered_tasks?: Record<string, string>;
    shooting_notes?: Array<DraftShootingNote>;
    contexts?: Record<string, SceneContext>;
    expired_reference_ids?: Array<string>;
    stale_scene_ids?: Array<string>;
    comparison_shots?: Record<string, Array<string>>;
    analysis_task_id?: (string | null);
    object_task_ids?: Record<string, string>;
    object_task_statuses?: Record<string, string>;
    waiting_scene_ids?: Array<string>;
    blocked_scenes?: Record<string, string>;
    conflicts?: Array<ObjectConflict>;
    runs?: Array<SceneRun>;
    temporary_edits?: (TemporaryInputs | null);
    outdated_edits?: boolean;
};

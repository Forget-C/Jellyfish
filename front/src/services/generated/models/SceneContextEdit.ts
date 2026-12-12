/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { DraftShootingNote } from './DraftShootingNote';
/**
 * 只接受人工选定的模型身份和拍摄要求。
 */
export type SceneContextEdit = {
    revision: number;
    scene_id: string;
    shooting_notes?: (Array<DraftShootingNote> | null);
    note?: string;
    model_id?: (string | null);
    model_changed?: boolean;
    object_task?: (string | null);
    object_action?: 'saved' | 'skip' | 'adopt' | 'refresh' | 'discard';
    choices?: Record<string, (string | null)>;
    expected_images?: Record<string, string>;
    story_ids?: Record<string, string>;
};

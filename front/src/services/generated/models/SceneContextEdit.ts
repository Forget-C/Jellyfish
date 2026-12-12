/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { DraftShootingNote } from './DraftShootingNote';
/**
 * scope 为 note 时只保存本场补充，为 shared_notes 时只保存共享解释。
 */
export type SceneContextEdit = {
    revision: number;
    scene_id: string;
    scope?: 'context' | 'note' | 'shared_notes';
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

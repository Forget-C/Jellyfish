/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ShootingScope } from './ShootingScope';
/**
 * 受理时固定的用途标记，不接受草稿直接传入。
 */
export type SceneShootingNote = {
    id: string;
    text: string;
    excerpt?: string;
    scope?: (ShootingScope | null);
    previous_scope_text?: string;
    choice?: 'adopt' | 'delegate' | 'skip' | 'review';
    source?: 'user' | 'check';
    scene_ids?: (Array<string> | null);
    continuity_fact?: boolean;
    last_shot_only?: boolean;
};

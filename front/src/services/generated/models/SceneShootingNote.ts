/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { NoteTarget } from './NoteTarget';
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
    /**
     * 本版原文的说明出处，独立于解释适用范围。
     */
    source_note_ids?: Array<string>;
    /**
     * 可追溯的原文明示要求。
     */
    explicit?: boolean;
    target?: (NoteTarget | null);
    /**
     * 方案中的具体实现，独立于原文要求和解释。
     */
    implementation?: string;
    scene_ids?: (Array<string> | null);
    target_member_ids?: Array<string>;
    continuity_fact?: boolean;
    last_shot_only?: boolean;
};

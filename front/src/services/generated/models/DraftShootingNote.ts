/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { NoteTarget } from './NoteTarget';
import type { ShootingScope } from './ShootingScope';
import type { SourceSpan } from './SourceSpan';
/**
 * 全章、选段或指定场次共享的解释，逐场排除优先。
 */
export type DraftShootingNote = {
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
    removed_scenes?: Array<string>;
    removed_exclusions?: Array<string>;
    excluded?: Array<string>;
    /**
     * 初次提炼内容，用于识别经人工改写后的同源条目。
     */
    extracted_text?: (string | null);
    /**
     * 与说明冲突的本章正文位置。
     */
    conflict_span?: (SourceSpan | null);
};

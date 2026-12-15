/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ShootingScope } from './ShootingScope';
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
    scene_ids?: (Array<string> | null);
    excluded?: Array<string>;
};

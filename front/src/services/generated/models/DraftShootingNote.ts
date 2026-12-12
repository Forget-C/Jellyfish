/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ShootingScope } from './ShootingScope';
/**
 * 同一份原文的共享解释，只保存逐场排除的例外。
 */
export type DraftShootingNote = {
    id: string;
    text: string;
    excerpt?: string;
    scope?: (ShootingScope | null);
    previous_scope_text?: string;
    choice?: 'adopt' | 'delegate' | 'skip' | 'review';
    source?: 'user' | 'check';
    excluded?: Array<string>;
};

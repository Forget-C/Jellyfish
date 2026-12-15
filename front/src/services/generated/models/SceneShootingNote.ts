/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ShootingScope } from './ShootingScope';
/**
 * 草稿的指定场次范围，受理后仅记录当前命中的场次。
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
};

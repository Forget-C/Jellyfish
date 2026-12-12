/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ChapterShot } from './ChapterShot';
/**
 * 预演确定的稳定场次身份。
 */
export type ChapterSceneTarget = {
    kind: 'chapter_scene';
    title: string;
    /**
     * 调整时填现有场次卡 ID，追加场次时省略
     */
    card_id?: (string | null);
    excerpt: string;
    start?: (number | null);
    shots?: Array<ChapterShot>;
    scene_id: string;
    affected_shots: Array<string>;
};

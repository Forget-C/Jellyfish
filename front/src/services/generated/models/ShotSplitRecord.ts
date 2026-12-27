/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { PlanShot } from './PlanShot';
/**
 * 保留原画面和约束，供连续拆镜后回看。
 */
export type ShotSplitRecord = {
    kind: 'action' | 'dialogue' | 'sound' | 'time' | 'script';
    note: string;
    original: PlanShot;
    children: Array<string>;
    /**
     * 拆分当时归属不明的声画来源及原说明，当前状态见分镜核对
     */
    unassigned_cues?: Record<string, string>;
};

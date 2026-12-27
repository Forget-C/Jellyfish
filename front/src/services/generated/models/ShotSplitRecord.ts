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
};

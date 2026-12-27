/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { PlanShot } from './PlanShot';
/**
 * 一次切点产生两镜，局部设计按来源指定后镜承担，其余归前镜。
 */
export type SplitShot = {
    kind: 'action' | 'dialogue' | 'sound' | 'time' | 'script';
    note: string;
    shot_id: string;
    parts: Array<PlanShot>;
    second_designs?: Array<string>;
};

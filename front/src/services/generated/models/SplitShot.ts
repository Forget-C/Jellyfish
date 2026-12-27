/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { PlanShot } from './PlanShot';
/**
 * 一次切点产生两镜，未定的声画落点留待拆分后指定，其余局部设计默认归前镜。
 */
export type SplitShot = {
    kind: 'action' | 'dialogue' | 'sound' | 'time' | 'script';
    note: string;
    shot_id: string;
    parts: Array<PlanShot>;
    second_designs?: Array<string>;
};

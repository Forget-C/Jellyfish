/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { PlanShot } from './PlanShot';
/**
 * 按合镜时的顺序保存两阶段来源、拍法与局部时限。
 */
export type ShotMergeRecord = {
    originals: Array<PlanShot>;
    child: string;
};

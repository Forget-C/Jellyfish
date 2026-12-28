/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { PlanShot } from './PlanShot';
import type { ShotTiming } from './ShotTiming';
/**
 * 首次调整声画安排时保留加入镜头的原始依据。
 */
export type InitialContinuity = {
    shot: PlanShot;
    timing: (ShotTiming | null);
};

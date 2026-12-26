/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ArtDecision } from './ArtDecision';
import type { CameraDecision } from './CameraDecision';
import type { SharedDirection } from './SharedDirection';
import type { ShootingSpace } from './ShootingSpace';
/**
 * 方案采用的整体阐述、局部导演决定和按场次定位的美术与摄影文字。
 */
export type PlanDirection = {
    spaces?: Array<ShootingSpace>;
    camera?: Record<string, CameraDecision>;
    art?: Record<string, ArtDecision>;
    shared?: Array<SharedDirection>;
    reasons?: Record<string, string>;
    statement?: string;
    decisions?: Record<string, string>;
};

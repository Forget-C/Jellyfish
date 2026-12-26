/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ArtDecision } from './ArtDecision';
import type { CameraDecision } from './CameraDecision';
import type { SharedDirection } from './SharedDirection';
/**
 * 方案采用的整体阐述、局部导演决定和按场次定位的美术、摄影及按参与者定位的临场表演。
 */
export type PlanDirection = {
    performance?: Record<string, string>;
    camera?: Record<string, CameraDecision>;
    art?: Record<string, ArtDecision>;
    shared?: Array<SharedDirection>;
    reasons?: Record<string, string>;
    statement?: string;
    decisions?: Record<string, string>;
};

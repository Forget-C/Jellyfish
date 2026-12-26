/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ArtDecision } from './ArtDecision';
import type { SharedDirection } from './SharedDirection';
/**
 * 方案采用的整体阐述与按场次或剧情条目 ID 定位的局部决定。
 */
export type PlanDirection = {
    art?: Record<string, ArtDecision>;
    shared?: Array<SharedDirection>;
    reasons?: Record<string, string>;
    statement?: string;
    decisions?: Record<string, string>;
};

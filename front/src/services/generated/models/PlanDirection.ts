/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ArtDecision } from './ArtDecision';
import type { SharedDirection } from './SharedDirection';
import type { SoundDecision } from './SoundDecision';
/**
 * 方案采用的整体阐述、局部导演决定、场次美术与条目声音。
 */
export type PlanDirection = {
    sound?: Record<string, SoundDecision>;
    art?: Record<string, ArtDecision>;
    shared?: Array<SharedDirection>;
    reasons?: Record<string, string>;
    statement?: string;
    decisions?: Record<string, string>;
};

/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { SceneContinuity } from './SceneContinuity';
/**
 * 核对页面所见的划分修订。
 */
export type GenerationRequest = {
    revision: number;
    scene_id?: (string | null);
    continuity?: (SceneContinuity | null);
};


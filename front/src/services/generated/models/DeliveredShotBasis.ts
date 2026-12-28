/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ContinuityNote } from './ContinuityNote';
import type { DeliveredAppearance } from './DeliveredAppearance';
import type { DeliveredSceneRange } from './DeliveredSceneRange';
import type { InitialContinuity } from './InitialContinuity';
import type { PlanCarry } from './PlanCarry';
import type { PlanRequirements } from './PlanRequirements';
import type { PlanShot } from './PlanShot';
import type { ScriptHeader } from './ScriptHeader';
import type { ShotDesign } from './ShotDesign';
import type { ShotTiming } from './ShotTiming';
import type { StillPosition } from './StillPosition';
import type { VideoPosition } from './VideoPosition';
/**
 * 按画布卡号固定交付时采用的分场、条目与本镜决定。
 */
export type DeliveredShotBasis = {
    scene: ScriptHeader;
    scene_number: number;
    cross_scenes?: Array<DeliveredSceneRange>;
    items: Record<string, string>;
    shot: PlanShot;
    initial_continuity?: (InitialContinuity | null);
    timing?: (ShotTiming | null);
    appearances?: Array<DeliveredAppearance>;
    requirements?: (PlanRequirements | null);
    designs: Array<ShotDesign>;
    continuity: Array<ContinuityNote>;
    carry: Array<PlanCarry>;
    still_positions?: Array<StillPosition>;
    video_positions?: Array<VideoPosition>;
};

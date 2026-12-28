/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AlternativeBridge } from './AlternativeBridge';
import type { ContinuityNote } from './ContinuityNote';
import type { DeliveredAppearance } from './DeliveredAppearance';
import type { DeliveredSceneRange } from './DeliveredSceneRange';
import type { FollowStillBridge } from './FollowStillBridge';
import type { InitialContinuity } from './InitialContinuity';
import type { OutputBridge } from './OutputBridge';
import type { PendingBridge } from './PendingBridge';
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
    /**
     * 本镜首次加入画布时的交付批次，首交为 1
     */
    delivery_batch?: (number | null);
    /**
     * 来源键对应固定共同设计下标，引用时逐镜 content 留空
     */
    shared_refs?: Record<string, number>;
    designs: Array<ShotDesign>;
    continuity: Array<ContinuityNote>;
    carry: Array<PlanCarry>;
    still_positions?: Array<StillPosition>;
    /**
     * 按后段位置固定视觉承接条件，独立于实际首帧输入
     */
    incoming_bridges?: Record<string, (PendingBridge | OutputBridge | AlternativeBridge | FollowStillBridge)>;
    video_positions?: Array<VideoPosition>;
};

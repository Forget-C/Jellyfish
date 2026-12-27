/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ArtDecision } from './ArtDecision';
import type { BlockingDecision } from './BlockingDecision';
import type { CameraDecision } from './CameraDecision';
import type { ContinuityNote } from './ContinuityNote';
import type { EditingDecision } from './EditingDecision';
import type { PlanCarry } from './PlanCarry';
import type { SharedCue } from './SharedCue';
import type { SharedDirection } from './SharedDirection';
import type { ShootingSpace } from './ShootingSpace';
import type { SoundDecision } from './SoundDecision';
/**
 * 方案采用的整体阐述、局部导演决定和按场次定位的美术、摄影、剪辑、按条目定位的声音与走位及按参与者定位的临场表演。
 */
export type PlanDirection = {
    cues?: Record<string, SharedCue>;
    carry?: Array<PlanCarry>;
    continuity?: Array<ContinuityNote>;
    blocking?: Record<string, BlockingDecision>;
    editing?: Record<string, EditingDecision>;
    performance?: Record<string, string>;
    spaces?: Array<ShootingSpace>;
    camera?: Record<string, CameraDecision>;
    sound?: Record<string, SoundDecision>;
    art?: Record<string, ArtDecision>;
    shared?: Array<SharedDirection>;
    reasons?: Record<string, string>;
    statement?: string;
    decisions?: Record<string, string>;
};

/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { PositionPromptRead } from './PositionPromptRead';
import type { StillPosition } from './StillPosition';
import type { VideoAlternativeRead } from './VideoAlternativeRead';
import type { VideoPosition } from './VideoPosition';
/**
 * 拆合原镜的只读安排，不作为当前制作输入。
 */
export type ProductionHistory = {
    still_positions: Array<StillPosition>;
    video_positions: Array<VideoPosition>;
    alternatives: Array<VideoAlternativeRead>;
    position_prompts: Array<PositionPromptRead>;
};

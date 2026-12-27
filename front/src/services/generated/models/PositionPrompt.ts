/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { PositionPromptImage } from './PositionPromptImage';
/**
 * 方案内图片或视频正文，按镜头和拍法内的稳定位置定位。
 */
export type PositionPrompt = {
    references?: Array<PositionPromptImage>;
    shot_id: string;
    approach_id: string;
    position_id: string;
    purpose: 'image' | 'key_frame' | 'start_frame' | 'end_frame' | 'video' | 'segment';
    text: string;
};

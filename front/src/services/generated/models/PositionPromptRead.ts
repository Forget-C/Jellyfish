/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { PositionPromptImage } from './PositionPromptImage';
/**
 * 编写时的正式镜头、位置与适用设计，后续修改制作安排不会刷新原依据。
 */
export type PositionPromptRead = {
    references?: Array<PositionPromptImage>;
    shot_id: string;
    approach_id: string;
    position_id: string;
    purpose: 'image' | 'key_frame' | 'start_frame' | 'end_frame' | 'video' | 'segment';
    text: string;
    basis: Record<string, any>;
};

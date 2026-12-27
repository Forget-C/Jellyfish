/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { PositionPromptImage } from './PositionPromptImage';
/**
 * 首次编写可没有现稿。
 */
export type PromptDraft = {
    references?: Array<PositionPromptImage>;
    shot_id: string;
    approach_id: string;
    position_id: string;
    purpose: 'image' | 'key_frame' | 'start_frame' | 'end_frame' | 'video' | 'segment';
    text?: string;
};

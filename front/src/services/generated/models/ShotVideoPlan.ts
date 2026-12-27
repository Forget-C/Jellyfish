/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CanvasModelCapability } from './CanvasModelCapability';
import type { ShotExternalSource } from './ShotExternalSource';
import type { VideoModelConfig } from './VideoModelConfig';
/**
 * 规划时选用的参数与能力快照，仅用于展示和复核，执行仍以当前预检为准。
 */
export type ShotVideoPlan = {
    model_id: string;
    mode: 'text_to_video' | 'first_frame' | 'first_last_frames' | 'key_frames' | 'reference_images' | 'subject_reference' | 'reference_videos' | 'edit_video';
    config: VideoModelConfig;
    capability: CanvasModelCapability;
    first_frame?: (ShotExternalSource | null);
};

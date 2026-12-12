/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { StoryboardBoundaryState } from './StoryboardBoundaryState';
/**
 * 同一故事镜头的独立生产卡和明确覆盖。
 */
export type CanvasStoryboardSegment = {
    id: string;
    occurrence_id: string;
    model_card_id: string;
    basis_card_id: string;
    object_ids: Array<string>;
    condition_ids: Array<string>;
    seconds?: (number | null);
    mode?: ('text_to_video' | 'first_frame' | 'first_last_frames' | 'key_frames' | 'reference_images' | 'subject_reference' | 'reference_videos' | 'edit_video' | null);
    resolution?: (string | null);
    start_state?: (StoryboardBoundaryState | null);
    end_state?: (StoryboardBoundaryState | null);
    cut_reason?: (string | null);
};


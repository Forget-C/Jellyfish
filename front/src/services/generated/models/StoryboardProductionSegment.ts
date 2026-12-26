/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { StoryboardBoundaryState } from './StoryboardBoundaryState';
/**
 * 组织能力只安排既有动作的分段时间与有效画幅。
 */
export type StoryboardProductionSegment = {
    id: string;
    excerpt: string;
    seconds?: (number | null);
    ratio: string;
    resolution?: (string | null);
    mode?: ('text_to_video' | 'first_frame' | 'first_last_frames' | 'key_frames' | 'reference_images' | 'subject_reference' | 'reference_videos' | 'edit_video' | null);
    start_state?: (StoryboardBoundaryState | null);
    end_state?: (StoryboardBoundaryState | null);
    cut_reason?: (string | null);
};


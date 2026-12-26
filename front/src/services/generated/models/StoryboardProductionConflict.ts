/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { StoryboardProductionOption } from './StoryboardProductionOption';
import type { StoryboardProductionSegment } from './StoryboardProductionSegment';
/**
 * Why the current production model could not preserve a retained story shot.
 */
export type StoryboardProductionConflict = {
    shot_id: string;
    model_id: string;
    estimated_seconds?: (number | null);
    requirements: string;
    modes?: Array<'text_to_video' | 'first_frame' | 'first_last_frames' | 'key_frames' | 'reference_images' | 'subject_reference' | 'reference_videos' | 'edit_video'>;
    available_options?: Array<StoryboardProductionOption>;
    retime_seconds?: (number | null);
    attempted_segments?: Array<StoryboardProductionSegment>;
};


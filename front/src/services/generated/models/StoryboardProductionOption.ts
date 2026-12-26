/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * Known legal outputs for one reference mode and resolution.
 */
export type StoryboardProductionOption = {
    mode: 'text_to_video' | 'first_frame' | 'first_last_frames' | 'key_frames' | 'reference_images' | 'subject_reference' | 'reference_videos' | 'edit_video';
    resolution?: (string | null);
    ratios: Array<string>;
    seconds: Array<number>;
};


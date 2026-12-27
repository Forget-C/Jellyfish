/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { SegmentNotes } from './SegmentNotes';
import type { ShotProductionPosition } from './ShotProductionPosition';
import type { VideoImageInput } from './VideoImageInput';
/**
 * 主拍法沿用镜头 UUID。起止为镜内秒，生成时长可包含余量。
 */
export type VideoPosition = {
    shot_id: string;
    approach_id: string;
    position: ShotProductionPosition;
    segment?: (SegmentNotes | null);
    start_seconds: number;
    end_seconds: number;
    model_id: string;
    mode: 'text_to_video' | 'first_frame' | 'first_last_frames' | 'key_frames' | 'reference_images' | 'subject_reference' | 'reference_videos' | 'edit_video';
    resolution?: (string | null);
    ratio: string;
    seconds: number;
    audio?: (boolean | null);
    references?: Array<'image' | 'video' | 'audio'>;
    image_inputs?: Array<VideoImageInput>;
};

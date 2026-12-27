/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { VideoImageSource } from './VideoImageSource';
/**
 * 一次图片输入可对应多个同用途的本镜原件指向。
 */
export type VideoImageInput = {
    file_id: string;
    role: 'start_frame' | 'end_frame' | 'key_frame' | 'subject' | 'reference';
    treatment: string;
    sources: Array<VideoImageSource>;
};

/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ShotExternalSource } from './ShotExternalSource';
import type { VideoModelConfig } from './VideoModelConfig';
/**
 * 上次自动应用的值，仅供编辑比较，不能作为执行授权。
 */
export type AppliedVideoConfig = {
    model_id: string;
    config: VideoModelConfig;
    first_frame?: (ShotExternalSource | null);
};

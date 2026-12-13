/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CanvasCheckBasis } from './CanvasCheckBasis';
import type { CanvasCheckContent } from './CanvasCheckContent';
import type { CanvasCheckItem } from './CanvasCheckItem';
/**
 * 按验收卡的要求和选模配置核对保存的正文。
 */
export type CanvasContentCheckPreview = {
    revision: number;
    content: CanvasCheckContent;
    observation_method?: 'text' | 'image' | 'video_frame' | 'video_sequence' | 'video_mixed';
    basis: CanvasCheckBasis;
    items: Array<CanvasCheckItem>;
    check_model_id?: (string | null);
    estimated_calls: number;
    reason?: (string | null);
};

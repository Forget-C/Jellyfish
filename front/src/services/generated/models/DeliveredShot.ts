/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CanvasStoryboardReferenceUse } from './CanvasStoryboardReferenceUse';
import type { CanvasStoryboardSegment } from './CanvasStoryboardSegment';
/**
 * 交付当时的镜头及制作卡对应，重新设计时不猜测原镜号。
 */
export type DeliveredShot = {
    shot_id: string;
    card_id: string;
    group_id: string;
    object_ids: Array<string>;
    model_card_ids: Array<string>;
    estimated_seconds?: (number | null);
    segments?: Array<CanvasStoryboardSegment>;
    reference_uses?: Array<CanvasStoryboardReferenceUse>;
    reference_overrides?: Record<string, string>;
    original: (string | null);
    description: string;
};

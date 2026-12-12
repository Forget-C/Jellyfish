/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CanvasStoryboardReferenceUse } from './CanvasStoryboardReferenceUse';
import type { CanvasStoryboardSegment } from './CanvasStoryboardSegment';
/**
 * 镜头的明确参与关系，与画布分组的显示职责分开。
 */
export type CanvasStoryboardShot = {
    shot_id: string;
    card_id: string;
    group_id: string;
    object_ids: Array<string>;
    model_card_ids: Array<string>;
    estimated_seconds?: (number | null);
    segments?: Array<CanvasStoryboardSegment>;
    reference_uses?: Array<CanvasStoryboardReferenceUse>;
    reference_overrides?: Record<string, string>;
};


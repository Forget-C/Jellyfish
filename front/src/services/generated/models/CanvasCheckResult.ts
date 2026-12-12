/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CanvasCheckMediaObservation } from './CanvasCheckMediaObservation';
import type { CanvasCheckTextEvidence } from './CanvasCheckTextEvidence';
/**
 * 结论只覆盖这一项的已观测依据。
 */
export type CanvasCheckResult = {
    item_id: string;
    outcome: 'conforming' | 'nonconforming' | 'risk' | 'indeterminate';
    message: string;
    boundary: string;
    suggestion?: (string | null);
    submitted_excerpt?: (string | null);
    text_evidence?: Array<CanvasCheckTextEvidence>;
    observed_media?: Array<CanvasCheckMediaObservation>;
};

/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CanvasModelCapability } from './CanvasModelCapability';
import type { ModelCategoryKey } from './ModelCategoryKey';
/**
 * Current capability or a reason the pinned or default model cannot be used.
 */
export type CanvasModelOptionDetail = {
    id: string;
    name?: (string | null);
    category?: (ModelCategoryKey | null);
    unavailable_reason?: ('model_not_found' | 'provider_disabled' | 'provider_unavailable' | 'operation_unavailable' | null);
    capability?: (CanvasModelCapability | null);
};


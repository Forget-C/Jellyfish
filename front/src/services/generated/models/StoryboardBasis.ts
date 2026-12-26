/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CanvasModelCapability } from './CanvasModelCapability';
import type { StoryboardBasisObject } from './StoryboardBasisObject';
/**
 * 提交时以同一来源、准备修订及参考身份重新核对。
 */
export type StoryboardBasis = {
    source_text: string;
    shooting_notes?: Array<Record<string, any>>;
    objects: Array<StoryboardBasisObject>;
    production_model_name?: (string | null);
    production_capability?: (CanvasModelCapability | null);
    token: string;
    source_changed: boolean;
    preparation_revision: number;
    preparation_stale: boolean;
    object_task_active: boolean;
};


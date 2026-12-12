/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CanvasModelCapability } from './CanvasModelCapability';
import type { StoryboardBasisObject } from './StoryboardBasisObject';
/**
 * 原任务采用的场次摘录、拍摄解释和对象身份。
 */
export type StoryboardFrozenBasis = {
    source_text: string;
    shooting_notes?: Array<Record<string, any>>;
    objects: Array<StoryboardBasisObject>;
    production_model_name?: (string | null);
    production_capability?: (CanvasModelCapability | null);
};


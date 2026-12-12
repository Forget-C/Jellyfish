/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CanvasSourceIndex } from './CanvasSourceIndex';
import type { CanvasStoryboardApplicability } from './CanvasStoryboardApplicability';
/**
 * 保留创建来源，人工修改不会把提取卡变为人工新增卡。
 */
export type CanvasStoryboardOrigin = {
    semantic_key: string;
    sources?: Array<CanvasSourceIndex>;
    manual_scene_ids?: Array<string>;
    manually_edited?: boolean;
    applicability?: (CanvasStoryboardApplicability | null);
};

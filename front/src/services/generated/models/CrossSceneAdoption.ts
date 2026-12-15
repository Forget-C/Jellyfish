/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { SharedAppearanceEdit } from './SharedAppearanceEdit';
import type { StoryAdjustment } from './StoryAdjustment';
export type CrossSceneAdoption = {
    revision: number;
    /**
     * 各场保留的任务 ID 或等待授权，与本场对象编辑使用相同的影响核对。
     */
    expected_impact?: (Record<string, (string | null)> | null);
    shared_descriptions?: Array<SharedAppearanceEdit>;
    safe_only?: boolean;
    decisions: Record<string, any>;
    adjustment?: (StoryAdjustment | null);
    group_changes?: Record<string, any>;
    group_names?: Record<string, any>;
};

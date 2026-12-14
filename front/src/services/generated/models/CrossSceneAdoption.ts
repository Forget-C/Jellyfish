/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { StoryAdjustment } from './StoryAdjustment';
export type CrossSceneAdoption = {
    revision: number;
    safe_only?: boolean;
    decisions: Record<string, any>;
    adjustment?: (StoryAdjustment | null);
    group_changes?: Record<string, any>;
    group_names?: Record<string, any>;
};

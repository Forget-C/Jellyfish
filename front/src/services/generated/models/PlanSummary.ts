/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type PlanSummary = {
    id: string;
    name: string;
    revision: number;
    updated_at: string;
    scene_count: number;
    /**
     * 正式分镜覆盖全部条目且规则核对通过的场次数
     */
    storyboard_scene_count?: number;
    current_script: boolean;
};

/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 跨场一镜在剧本及计划拍摄中的位置。条目顺序仍由本镜决定。
 */
export type DeliveredSceneRange = {
    id: string;
    heading?: string;
    source_number?: string;
    title?: string;
    location?: string;
    interior_exterior?: string;
    time_of_day?: string;
    story_time?: string;
    narrative_form?: string;
    notes?: string;
    requirements?: string;
    scene_number: number;
    shooting_number: number;
    item_ids: Array<string>;
};

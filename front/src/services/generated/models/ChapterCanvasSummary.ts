/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 章节画布列表上的场次生成摘要。
 */
export type ChapterCanvasSummary = {
    id: string;
    name: string;
    revision: number;
    cover_file_id?: (string | null);
    updated_at: string;
    scene_summary?: (string | null);
    scene_count?: (number | null);
    /**
     * 原文分镜流程中已交付镜头的场数
     */
    storyboard_scene_count?: (number | null);
};

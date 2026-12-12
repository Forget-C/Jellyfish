/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 项目全量统计，不受章节列表分页或单一制作阶段影响。
 */
export type ProjectFacts = {
    chapters: number;
    missing_source: boolean;
    canvases: number;
    drafts: number;
    awaiting_answer: number;
    failed: number;
    /**
     * 需要创作者处理的当前任务数。
     */
    readonly pending: number;
};

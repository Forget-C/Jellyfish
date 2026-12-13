/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { DraftScene } from './DraftScene';
/**
 * 仅提供当前修订的任务及其可编辑候选。
 */
export type DivisionAnalysis = {
    task_id: string;
    status: string;
    candidates: Array<DraftScene>;
    review_scene_ids: Array<string>;
};

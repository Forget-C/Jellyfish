/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { DraftScene } from './DraftScene';
import type { DraftShootingNote } from './DraftShootingNote';
import type { SourceNote } from './SourceNote';
/**
 * 仅提供当前修订的任务及其可编辑候选。
 */
export type DivisionAnalysis = {
    task_id: string;
    status: string;
    candidates: Array<DraftScene>;
    review_scene_ids: Array<string>;
    source_notes: Array<SourceNote>;
    shooting_notes: Array<DraftShootingNote>;
    uncertain_scene_ids: Array<string>;
    retry_reuses_analysis?: boolean;
};

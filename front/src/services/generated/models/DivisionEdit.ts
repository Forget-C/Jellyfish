/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { DraftScene } from './DraftScene';
import type { SourceNote } from './SourceNote';
/**
 * 合并时按新场次指定沿用哪个原场次的目标视频模型，服务端核对原范围和选择。
 */
export type DivisionEdit = {
    revision: number;
    source_version: string;
    name?: (string | null);
    scenes: Array<DraftScene>;
    source_notes?: Array<SourceNote>;
    stage: 'division' | 'configure';
    /**
     * 明确确认的本次智能划分任务，放弃时不传。
     */
    confirmed_analysis_id?: (string | null);
    merge_model_sources?: Record<string, string>;
    discard_candidate_scenes?: Array<string>;
};

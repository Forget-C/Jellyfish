/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ChapterRepairBasis } from './ChapterRepairBasis';
import type { SourceExplanation } from './SourceExplanation';
/**
 * 原文优化的提交回执标识和输入。
 */
export type ChapterRepairRequest = {
    /**
     * 业务操作的请求标识
     */
    request_id: string;
    chapter_id?: (string | null);
    project_id?: (string | null);
    draft_id?: (string | null);
    /**
     * 待精简的完整原文
     */
    script_text: string;
    /**
     * 本次检查的补充解释
     */
    source_explanations?: Array<SourceExplanation>;
    /**
     * 同一原文和解释版本的检查结果及修复选择
     */
    consistency: ChapterRepairBasis;
    /**
     * 原检查任务。仅旧请求回放可省略。
     */
    check_task_id?: (string | null);
};

/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { SourceExplanation } from './SourceExplanation';
/**
 * 原文一致性检查的提交回执标识和输入。
 */
export type ChapterConsistencyRequest = {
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
};

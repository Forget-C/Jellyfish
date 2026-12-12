/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { SelectedRepairIssue } from './SelectedRepairIssue';
/**
 * 检查依据和用户选中的问题。
 */
export type ChapterRepairBasis = {
    /**
     * 明确选择的修复问题
     */
    issues: Array<SelectedRepairIssue>;
    /**
     * 是否发现问题
     */
    has_issues: boolean;
    policy_version?: (number | null);
    check_scope?: 'character_confusion' | 'source_consistency';
    review_version?: (string | null);
    source_version?: (string | null);
    explanation_version?: (string | null);
    /**
     * 总结（可选）
     */
    summary?: (string | null);
};


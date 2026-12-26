/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AnalysisFollowup } from './AnalysisFollowup';
import type { FactTarget } from './FactTarget';
import type { ScriptBoundaryDecision } from './ScriptBoundaryDecision';
import type { ScriptReview } from './ScriptReview';
import type { ScriptRewrite } from './ScriptRewrite';
import type { SourceDecision } from './SourceDecision';
import type { SourceSpan } from './SourceSpan';
/**
 * 重新分析必须显式选择范围，位置按保存版本的 Unicode 码点计数。
 */
export type SourceAnalysisRequest = {
    request_id: string;
    /**
     * 仅供核对已有章节归属，不可切换项目
     */
    project_id?: (string | null);
    /**
     * 首次或整章分析需分段时先返回 409 与预计范围，确认后置为 false 再提交
     */
    review_segments?: boolean;
    followup?: (AnalysisFollowup | null);
    suggestion?: string;
    interactive?: boolean;
    decision?: (SourceDecision | null);
    fact_target?: (FactTarget | null);
    rewrite?: (ScriptRewrite | null);
    semantic?: (ScriptReview | null);
    boundary?: (ScriptBoundaryDecision | null);
    scope?: 'first' | 'update' | 'selection' | 'identity' | 'full' | 'classification' | 'identity_reading' | 'references' | 'story_facts' | 'outline' | 'script';
    spans?: Array<SourceSpan>;
    basis_version?: (string | null);
};

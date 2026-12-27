/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AnalysisFollowup } from './AnalysisFollowup';
import type { FactTarget } from './FactTarget';
import type { SourceClassification } from './SourceClassification';
import type { SourceExplanation } from './SourceExplanation';
import type { SourceIdentity } from './SourceIdentity';
import type { SourceSpan } from './SourceSpan';
/**
 * 本地草稿只提交分析所需的依据。
 */
export type DraftAnalysisRequest = {
    request_id: string;
    /**
     * 首次或整章分析需分段时先返回 409 与预计范围，确认后置为 false 再提交
     */
    review_segments?: boolean;
    followup?: (AnalysisFollowup | null);
    project_id: string;
    chapter_id?: (string | null);
    suggestion?: string;
    fact_target?: (FactTarget | null);
    scope?: 'first' | 'update' | 'selection' | 'identity' | 'full' | 'classification' | 'identity_reading' | 'references' | 'story_facts' | 'outline' | 'script';
    spans?: Array<SourceSpan>;
    previous_task_id?: (string | null);
    draft_id: string;
    raw_text: string;
    source_explanations?: Array<SourceExplanation>;
    source_classifications?: Array<SourceClassification>;
    source_identities?: Array<SourceIdentity>;
};

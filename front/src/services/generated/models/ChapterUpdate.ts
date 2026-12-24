/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ChapterOutlineEdit } from './ChapterOutlineEdit';
import type { ChapterRelationDecision } from './ChapterRelationDecision';
import type { ChapterStatus } from './ChapterStatus';
import type { DraftAnalysisReceipt } from './DraftAnalysisReceipt';
import type { IdentityChange } from './IdentityChange';
import type { RoleChanges } from './RoleChanges';
import type { SourceClassification } from './SourceClassification';
import type { SourceExplanation } from './SourceExplanation';
import type { SourceIdentity } from './SourceIdentity';
export type ChapterUpdate = {
    role_changes?: (RoleChanges | null);
    outline_edit?: (ChapterOutlineEdit | null);
    relation_decisions?: (Array<ChapterRelationDecision> | null);
    identity_changes?: (Array<IdentityChange> | null);
    draft_analysis?: (DraftAnalysisReceipt | null);
    /**
     * 先恢复本章整条保存记录，再应用本次编辑。
     */
    restore_record_id?: (number | null);
    request_id?: (string | null);
    expected_basis_version?: (string | null);
    project_id?: (string | null);
    index?: (number | null);
    title?: (string | null);
    summary?: (string | null);
    raw_text?: (string | null);
    source_explanations?: (Array<SourceExplanation> | null);
    source_classifications?: (Array<SourceClassification> | null);
    source_identities?: (Array<SourceIdentity> | null);
    condensed_text?: (string | null);
    status?: (ChapterStatus | null);
};

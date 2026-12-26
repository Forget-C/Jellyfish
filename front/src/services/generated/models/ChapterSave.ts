/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ChapterOutlineEdit } from './ChapterOutlineEdit';
import type { ChapterRelationDecision } from './ChapterRelationDecision';
import type { ChapterStatus } from './ChapterStatus';
import type { DeletionChoice } from './DeletionChoice';
import type { DraftAnalysisReceipt } from './DraftAnalysisReceipt';
import type { IdentityChange } from './IdentityChange';
import type { RoleChanges } from './RoleChanges';
import type { ScriptDraft } from './ScriptDraft';
import type { ScriptGuidance } from './ScriptGuidance';
import type { SourceClassification } from './SourceClassification';
import type { SourceExplanation } from './SourceExplanation';
import type { SourceIdentity } from './SourceIdentity';
/**
 * 正式保存必须核对编辑时读取的完整基线，预览仍可省略。
 */
export type ChapterSave = {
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
    expected_basis_version: string;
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
    source_choice?: (DeletionChoice | null);
    script_guidance?: (Array<ScriptGuidance> | null);
    structured_script?: (ScriptDraft | null);
    /**
     * 仅确认已采用剧本留存的身份依据键。
     */
    confirm_script_identities?: (Array<string> | null);
    /**
     * 明确同意本次故事层修改与剧本一并正式保存。
     */
    confirm_script_basis?: boolean;
    /**
     * 单独撤销最近一次未保存的剧情事实分析，仍待正式保存。
     */
    undo_fact_task_id?: (string | null);
};

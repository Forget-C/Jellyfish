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
import type { ScriptDraft } from './ScriptDraft';
import type { SourceClassification } from './SourceClassification';
import type { SourceExplanation } from './SourceExplanation';
import type { SourceIdentity } from './SourceIdentity';
export type ChapterCreate = {
    /**
     * 所属项目 ID
     */
    project_id: string;
    /**
     * 章节序号（项目内唯一）
     */
    index: number;
    /**
     * 章节标题
     */
    title: string;
    /**
     * 章节摘要
     */
    summary?: string;
    /**
     * 章节原文
     */
    raw_text?: string;
    source_explanations?: (Array<SourceExplanation> | null);
    source_classifications?: (Array<SourceClassification> | null);
    source_identities?: (Array<SourceIdentity> | null);
    /**
     * 精简原文
     */
    condensed_text?: string;
    /**
     * 章节状态
     */
    status?: ChapterStatus;
    structured_script?: (ScriptDraft | null);
    /**
     * 打开新建稿时核实的项目实例
     */
    project_instance_id?: (string | null);
    role_changes?: (RoleChanges | null);
    outline_edit?: (ChapterOutlineEdit | null);
    relation_decisions?: (Array<ChapterRelationDecision> | null);
    identity_changes?: (Array<IdentityChange> | null);
    draft_analysis?: (DraftAnalysisReceipt | null);
    request_id?: (string | null);
    /**
     * 章节 ID
     */
    id: string;
};

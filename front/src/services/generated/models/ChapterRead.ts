/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AdoptedScript } from './AdoptedScript';
import type { ChapterStatus } from './ChapterStatus';
import type { ScriptGuidance } from './ScriptGuidance';
import type { SourceClassification } from './SourceClassification';
import type { SourceExplanation } from './SourceExplanation';
import type { SourceIdentity } from './SourceIdentity';
export type ChapterRead = {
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
    id: string;
    /**
     * 区分同号重建章节的本机暂存范围
     */
    draft_instance_id?: (string | null);
    understanding?: (Record<string, any> | null);
    script_guidance?: (Array<ScriptGuidance> | null);
    structured_script?: (AdoptedScript | null);
    understanding_unsaved?: boolean;
    /**
     * 正式章节大纲概述的依据已失效
     */
    outline_needs_review?: boolean;
    /**
     * 摘要来自正式保存的章节大纲
     */
    summary_from_outline?: boolean;
    manual_decisions?: Array<Record<string, any>>;
    /**
     * 当前预计的下一个画布名称
     */
    next_canvas_name?: string;
    /**
     * 章节详情是否有进行中或已交付的拍摄方案
     */
    has_shooting_plan?: (boolean | null);
    /**
     * 尚未交付的拍摄方案与分镜草稿数
     */
    undelivered_count?: (number | null);
    /**
     * 已交付章节画布数
     */
    canvas_count?: (number | null);
    /**
     * 已确认场次数
     */
    sequence_count?: number;
    /**
     * 正式内容、理解与人工决定的完整编辑基线。
     */
    readonly basis_version: string;
};

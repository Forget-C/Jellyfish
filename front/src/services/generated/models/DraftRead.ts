/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CandidateBatch } from './CandidateBatch';
import type { DraftScene } from './DraftScene';
import type { DraftShootingNote } from './DraftShootingNote';
import type { ExplanationUpdate } from './ExplanationUpdate';
import type { ProductionSuggestion } from './ProductionSuggestion';
import type { SceneContext } from './SceneContext';
import type { SceneRun } from './SceneRun';
import type { SceneTaskEvidence } from './SceneTaskEvidence';
import type { SourceExplanation } from './SourceExplanation';
import type { SourceNote } from './SourceNote';
import type { TemporaryInputs_Output } from './TemporaryInputs_Output';
/**
 * 本次流程采用的整章正文与场次范围。
 */
export type DraftRead = {
    revision: number;
    source_version: string;
    name: string;
    scenes: Array<DraftScene>;
    source_notes?: Array<SourceNote>;
    stage: 'division' | 'configure';
    id: string;
    raw_text: string;
    production_suggestions?: Record<string, Array<ProductionSuggestion>>;
    original_shots?: Record<string, Array<string>>;
    canvas_id?: (string | null);
    delivering?: boolean;
    verifying_delivery?: boolean;
    delivery_failed?: boolean;
    delivered?: boolean;
    delivered_tasks?: Record<string, string>;
    shooting_notes?: Array<DraftShootingNote>;
    /**
     * 按故事身份 ID 和形象 ID 索引共享形象资料，未命名形象使用 default。
     */
    appearances?: Record<string, Record<string, Record<string, string>>>;
    /**
     * 草稿内独立维护的故事身份名称，按故事身份 ID 索引。
     */
    story_names?: Record<string, string>;
    candidate_edits?: Record<string, CandidateBatch>;
    contexts?: Record<string, SceneContext>;
    expired_reference_ids?: Array<string>;
    stale_scene_ids?: Array<string>;
    /**
     * 本方案采用的有效原文分类、身份及人工决定。
     */
    adopted_understanding?: (Record<string, any> | null);
    /**
     * 章节正式依据已变化，本方案仍沿用原理解。
     */
    understanding_updated?: boolean;
    /**
     * 本草稿已采用的同版原文补充解释。
     */
    current_explanations?: Array<SourceExplanation>;
    explanation_update?: (ExplanationUpdate | null);
    /**
     * 同版正文的有效解释与草稿已采用的版本不同。
     */
    explanations_updated?: boolean;
    comparison_evidence?: Record<string, SceneTaskEvidence>;
    comparison_shots?: Record<string, Array<string>>;
    analysis_task_id?: (string | null);
    /**
     * 仍有候选的整理任务，按任务 ID 提供进度或单独重试入口。
     */
    organization_tasks?: Record<string, 'running' | 'failed' | 'cancelled'>;
    object_task_ids?: Record<string, string>;
    object_review_states?: Record<string, 'empty' | 'pending' | 'reviewed'>;
    /**
     * 准备对象时需要补分析跨场线索的场次。
     */
    object_clue_scope?: Array<string>;
    clue_tasks?: Record<string, 'failed' | 'running'>;
    object_task_statuses?: Record<string, string>;
    waiting_scene_ids?: Array<string>;
    video_model_issues?: Record<string, 'unavailable' | 'missing'>;
    scene_blockers?: Record<string, Record<string, string>>;
    blocked_scenes?: Record<string, string>;
    /**
     * 对象修改前的成果及等待授权快照，包括未选场次。
     */
    object_impact?: Record<string, (string | null)>;
    retained_scene_ids?: Array<string>;
    runs?: Array<SceneRun>;
    temporary_edits?: (TemporaryInputs_Output | null);
    outdated_edits?: boolean;
    unselected_edits?: Record<string, Array<number>>;
};

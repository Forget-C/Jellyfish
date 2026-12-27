/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { DraftShootingNote } from './DraftShootingNote';
import type { PlanDecision } from './PlanDecision';
import type { ProductionMapping } from './ProductionMapping';
import type { SourceSpan } from './SourceSpan';
/**
 * references 只处理对象参考，note 只保存本场补充，shared_notes 只保存共享解释，object 和 remove_object 只更新指定对象。
 */
export type SceneContextEdit = {
    appearance_id?: (string | null);
    appearance_name?: (string | null);
    revision: number;
    scene_id: string;
    scope?: 'context' | 'references' | 'note' | 'allow_rediscovery' | 'remove_object' | 'shared_notes' | 'object' | 'decision';
    question_id?: (string | null);
    decision?: (PlanDecision | null);
    object_id?: (string | null);
    object_kind?: ('character' | 'scene' | 'prop' | null);
    object_span?: (SourceSpan | null);
    object_name?: (string | null);
    appearance_description?: (string | null);
    object_description?: (string | null);
    /**
     * 单条增改仅提交对应解释，移除时提交空列表。
     */
    shooting_note_id?: (string | null);
    shooting_notes?: (Array<DraftShootingNote> | null);
    note?: string;
    model_id?: (string | null);
    model_changed?: boolean;
    object_task?: (string | null);
    object_action?: 'saved' | 'skip' | 'adopt' | 'refresh' | 'discard' | 'undo_discard' | 'keep' | 'add';
    /**
     * 角色相册仅供原位置核验，新增或改选时请清空旧关联并在画布选择固定图片。
     */
    choices?: Record<string, (string | null)>;
    /**
     * 核对时各场保留的任务 ID，等待授权记为 null。空字典仅允许无影响的修改。
     */
    expected_impact?: (Record<string, (string | null)> | null);
    expected_images?: Record<string, string>;
    production_mapping?: (ProductionMapping | null);
    story_ids?: Record<string, string>;
};

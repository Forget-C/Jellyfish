/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { SceneContext } from './SceneContext';
import type { SceneContinuity } from './SceneContinuity';
import type { SceneShootingNote } from './SceneShootingNote';
import type { SourceExplanation } from './SourceExplanation';
/**
 * 仅使用受理快照，缺失的历史字段不能用当前配置补全。
 */
export type SceneTaskEvidence = {
    scene_id: string;
    task_id: string;
    source_text: string;
    text_model: string;
    context?: (SceneContext | null);
    continuity?: (SceneContinuity | null);
    predecessor_title?: (string | null);
    source_explanations?: (Array<SourceExplanation> | null);
    shooting_notes?: (Array<SceneShootingNote> | null);
    description_ids?: (Array<string> | null);
    prepared_reference_ids?: (Array<string> | null);
};

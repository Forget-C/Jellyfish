/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { BackfillDecision } from './BackfillDecision';
import type { RepairImpact } from './RepairImpact';
import type { SceneContext } from './SceneContext';
import type { SceneContinuity } from './SceneContinuity';
import type { SceneShootingNote } from './SceneShootingNote';
import type { SourceExplanation } from './SourceExplanation';
import type { StoryboardHistory } from './StoryboardHistory';
import type { StoryboardQuestion } from './StoryboardQuestion';
import type { StoryboardReviewIssue } from './StoryboardReviewIssue';
import type { StoryboardShotParticipation } from './StoryboardShotParticipation';
import type { StoryboardShotTiming } from './StoryboardShotTiming';
/**
 * 草稿当前采用的场次任务。
 */
export type SceneRun = {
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
    production_blocked?: boolean;
    production_alternatives?: Record<string, string>;
    retime_options?: Record<string, number>;
    repair_impact?: (RepairImpact | null);
    backfill?: Array<BackfillDecision>;
    review_status?: ('passed' | 'pending' | 'blocked' | null);
    candidate_revision?: (string | null);
    history: StoryboardHistory;
    stage?: (string | null);
    status: string;
    cancel_requested?: boolean;
    error?: (string | null);
    question?: (StoryboardQuestion | null);
    issues?: Array<StoryboardReviewIssue>;
    shots?: Array<string>;
    shot_participation?: Array<StoryboardShotParticipation>;
    shot_supplements?: Array<Array<string>>;
    manual_descriptions?: Record<string, string>;
    shot_timings?: Array<StoryboardShotTiming>;
    previous_shots?: Array<string>;
    descriptions?: Array<string>;
};

/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { SceneContext } from './SceneContext';
import type { SceneContinuity } from './SceneContinuity';
import type { StoryboardHistory } from './StoryboardHistory';
import type { StoryboardQuestion } from './StoryboardQuestion';
import type { StoryboardReviewIssue } from './StoryboardReviewIssue';
import type { StoryboardShotTiming } from './StoryboardShotTiming';
/**
 * 草稿当前采用的场次任务。
 */
export type SceneRun = {
    scene_id: string;
    task_id: string;
    source_text: string;
    text_model: string;
    review_status?: ('passed' | 'pending' | 'blocked' | null);
    candidate_revision?: (string | null);
    history: StoryboardHistory;
    context?: (SceneContext | null);
    status: string;
    cancel_requested?: boolean;
    continuity?: (SceneContinuity | null);
    error?: (string | null);
    question?: (StoryboardQuestion | null);
    issues?: Array<StoryboardReviewIssue>;
    shots?: Array<string>;
    shot_timings?: Array<StoryboardShotTiming>;
    previous_shots?: Array<string>;
    descriptions?: Array<string>;
};

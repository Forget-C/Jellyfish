/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { StoryboardCandidate } from './StoryboardCandidate';
import type { StoryboardFrozenBasis } from './StoryboardFrozenBasis';
import type { StoryboardProductionConflict } from './StoryboardProductionConflict';
import type { StoryboardRepairDetails } from './StoryboardRepairDetails';
import type { StoryboardReviewReport } from './StoryboardReviewReport';
import type { TaskStatus } from './TaskStatus';
/**
 * 真实任务状态及可核对的保留草案或审查候选。
 */
export type StoryboardTaskRead = {
    task_id: string;
    status: TaskStatus;
    stage: string;
    error?: (string | null);
    canvas_id: string;
    candidate_available?: boolean;
    retry_of_task_id?: (string | null);
    review_state?: ('pending' | 'incomplete' | 'passed' | 'warning' | 'conflict' | 'accepted' | 'stale' | null);
    interactive?: boolean;
    frozen_basis?: (StoryboardFrozenBasis | null);
    structure_issues?: Array<string>;
    repair_details?: (StoryboardRepairDetails | null);
    pending_application?: boolean;
    candidate?: (StoryboardCandidate | null);
    review?: (StoryboardReviewReport | null);
    accepted_conflict_ids?: Array<string>;
    saved_check?: boolean;
    reviewed_overwrite_productions?: boolean;
    reviewed_overwrite_card_ids?: Array<string>;
    production_conflicts?: Array<StoryboardProductionConflict>;
    production_base_revision?: (number | null);
};


/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AdoptedObject } from './AdoptedObject';
import type { DivisionClue } from './DivisionClue';
import type { PlanDecision } from './PlanDecision';
/**
 * 按场次保存用户已确认的选择。
 */
export type SceneContext = {
    decisions?: Record<string, PlanDecision>;
    note?: string;
    model_id?: (string | null);
    model_name?: (string | null);
    individual_model?: boolean;
    batch_model?: boolean;
    objects?: Array<AdoptedObject>;
    skipped_objects?: boolean;
    manual_memberships?: Array<string>;
    /**
     * 改稿后可靠对应的场次继续使用原候选批次。
     */
    candidate_key?: (string | null);
    reviewed_task?: (string | null);
    partial_object_task?: (string | null);
    rejected_objects?: Record<string, any>;
    independent_pairs?: Array<Array<string>>;
    merged_aliases?: Record<string, any>;
    merged_sources?: Record<string, any>;
    division_clues?: Array<DivisionClue>;
    division_summary?: (string | null);
    matched_objects?: Record<string, any>;
    pending_object_ids?: (Array<string> | null);
};

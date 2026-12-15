/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 修改指定候选，镜头序号按核对时所见的顺序从 1 开始。
 */
export type CandidateRevision = {
    revision: number;
    task_id: string;
    number?: number;
    action: 'describe' | 'split' | 'merge' | 'reorder' | 'scene' | 'restore' | 'appearance' | 'backfill' | 'design_only' | 'retime' | 'change_model';
    video_model_id?: (string | null);
    missed_id?: (string | null);
    backfill_choice?: ('confirm' | 'reject' | 'repair' | null);
    shot_id?: (string | null);
    source_object_id?: (string | null);
    target_object_id?: (string | null);
    description?: (string | null);
    split_at?: (number | null);
};

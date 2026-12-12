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
    action: 'describe' | 'split' | 'merge' | 'reorder' | 'scene' | 'restore';
    description?: (string | null);
    split_at?: (number | null);
};

/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 对指定候选中的一处场界作决定。
 */
export type ScriptBoundaryDecision = {
    task_id: string;
    start: number;
    placement: 'continue' | 'split';
};

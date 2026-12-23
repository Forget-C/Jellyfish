/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 针对最近一次分析选择关联重试、更新依据或独立分析（会新增消耗，费用未知）。
 */
export type AnalysisFollowup = {
    task_id: string;
    intent: 'retry' | 'revise' | 'reanalyze_with_new_budget';
    accept_duplicate_charge?: boolean;
};

/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 补漏的临时引用、对应成员和用户决定，保留未解决的必要依赖。
 */
export type BackfillDecision = {
    missed_id: string;
    appearance?: (string | null);
    member_id: (string | null);
    name: string;
    excerpt: string;
    shot_ids: Array<string>;
    required: boolean;
    choice?: ('confirm' | 'reject' | 'repair' | null);
    source_task_id: string;
};

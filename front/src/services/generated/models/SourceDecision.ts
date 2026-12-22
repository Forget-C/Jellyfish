/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 仅能答复当前任务正在等待的事项。
 */
export type SourceDecision = {
    task_id: string;
    question_id: string;
    action: 'answer' | 'reject' | 'extend';
    amount?: (number | null);
    answer?: (string | null);
};

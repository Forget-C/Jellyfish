/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { SourceIncrement } from './SourceIncrement';
/**
 * 仅能答复当前任务正在等待的事项。
 */
export type SourceDecision = {
    task_id: string;
    question_id: string;
    action: 'answer' | 'deny' | 'unknown' | 'refuse' | 'defer' | 'stop' | 'reject' | 'revoke' | 'extend';
    amount?: (number | null);
    increments?: (Array<SourceIncrement> | null);
    answer?: (string | null);
};


/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { BatchUsage } from './BatchUsage';
import type { ChapterImpact } from './ChapterImpact';
import type { TaskStatus } from './TaskStatus';
/**
 * 选中问题对应的只读成果，其他身份不随批次展示。
 */
export type BatchChapter = {
    batch_id: string;
    task_id: string;
    questions: Array<ChapterImpact>;
    status: TaskStatus;
    progress: (number | null);
    stage: string;
    findings: Array<string>;
    unresolved: Array<string>;
    chapter_usage: BatchUsage;
    batch_usage: BatchUsage;
    stop: string;
    revision: number;
    failure: string;
    retryable: boolean;
    saved?: boolean;
    draft_id?: (string | null);
    basis_version?: (string | null);
};

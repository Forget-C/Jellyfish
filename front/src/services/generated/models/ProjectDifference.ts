/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ChapterRolePreview } from './ChapterRolePreview';
/**
 * 一项核对只针对一个具体值及其出处和使用范围。
 */
export type ProjectDifference = {
    token?: string;
    decision?: string;
    decision_reason?: string;
    project_id?: string;
    chapter_id?: string;
    chapter_index?: number;
    kind: '新增' | '补充' | '修正' | '关联' | '追加出处' | '冲突' | '一致';
    owner: string;
    target: string;
    role?: (ChapterRolePreview | null);
    fact_id?: string;
    relation_id?: string;
    relation_decision?: string;
    peer_id?: string;
    semantic?: string;
    name: string;
    field: string;
    before: Array<string>;
    value: string;
    start: number;
    excerpt: string;
    conditions?: Record<string, string>;
    sentence?: string;
    support?: Array<string>;
    against?: Array<string>;
    reason: string;
    impact: string;
};

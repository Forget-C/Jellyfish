/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 按预览时的完整判断组核对，不能只采用其中一条重复依据。
 */
export type ChapterRelationDecision = {
    evidence: Array<Record<string, any>>;
    action: '确认当前判断' | '分期保留' | '纠正理解' | '有意留白' | '暂缓' | '明确排除';
    reason: string;
};

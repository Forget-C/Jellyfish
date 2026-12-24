/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 按预览时的完整判断组核对，不能只采用其中一条重复依据。
 */
export type ChapterRelationDecision = {
    /**
     * 关系提交完整依据组。事件及其独立判断提交含参与者和原判的单条完整事件。
     */
    subject?: 'relation' | 'event' | 'cognition' | 'statement' | 'reception' | 'transfer';
    evidence: Array<Record<string, any>>;
    action: '确认当前判断' | '分期保留' | '补充适用限制' | '纠正理解' | '有意留白' | '暂缓' | '明确排除' | '核实不存在并移除';
    reason: string;
};

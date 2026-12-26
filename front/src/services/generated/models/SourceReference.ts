/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ReferenceEvidence } from './ReferenceEvidence';
/**
 * 未指定 targets 时沿用所属身份；空列表表示不指定任何身份。
 */
export type SourceReference = {
    start: number;
    end: number;
    excerpt: string;
    needs_review?: boolean;
    targets?: (Array<string> | null);
    excluded?: Array<string>;
    origin?: '人工决定' | '原文明示' | '模型推断';
    certainty?: '已确定' | '有倾向' | '多候选' | '未知' | '有意留白';
    scope?: '成员' | '群体本身' | '部分成员未知';
    concealed?: boolean;
    reason?: string;
    evidence?: Array<ReferenceEvidence>;
};


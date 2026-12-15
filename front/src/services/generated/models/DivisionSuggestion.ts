/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { DivisionClue } from './DivisionClue';
/**
 * 模型返回原文逐字摘录，由服务转换字符范围，避免模型算错索引。
 */
export type DivisionSuggestion = {
    title: string;
    excerpt: string;
    purpose: string;
    clues?: Array<DivisionClue>;
    predecessor_number?: (number | null);
    continuity_reason?: (string | null);
    needs_review?: boolean;
};

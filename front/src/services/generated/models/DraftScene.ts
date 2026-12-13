/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { SourceSpan } from './SourceSpan';
/**
 * 稳定场次身份和按 Unicode 字符定位的原文范围。
 */
export type DraftScene = {
    id: string;
    title: string;
    span: SourceSpan;
    selected?: boolean;
    predecessor_id?: (string | null);
    continuity_source?: ('smart' | 'manual' | null);
    continuity_reason?: (string | null);
    continuity_text?: (string | null);
};

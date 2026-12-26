/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { SourceSpan } from './SourceSpan';
/**
 * 位置按原文字符计数，无法可靠定位时留空供人工核对。
 */
export type SyncPreview = {
    version: string;
    same_text: boolean;
    latest_text: string;
    unresolved: Array<string>;
    revision: number;
    positions: Record<string, (SourceSpan | null)>;
    references: Record<string, Array<(SourceSpan | null)>>;
    conflicts: Record<string, Array<string>>;
    direct: Array<string>;
    candidate_losses: Array<string>;
    dependent: Array<string>;
    results: Array<string>;
    waiting: Array<string>;
};


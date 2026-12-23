/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { SourceSpan } from './SourceSpan';
/**
 * 原任务发起者可读取的只读对照。
 */
export type RejectedRepairRead = {
    source_text: string;
    rejected_text: string;
    selected_ranges: Array<SourceSpan>;
    rejection_reason: string;
    applicable?: boolean;
};

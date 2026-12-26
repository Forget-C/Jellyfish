/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { SourceSpan } from './SourceSpan';
/**
 * 本版原文中的说明或主动排除的剧情，不参与场次编号和承接。
 */
export type SourceNote = {
    id: string;
    span: SourceSpan;
    category?: 'production' | 'background' | 'shooting' | 'continuity' | 'cross_episode' | 'pending' | 'other' | 'excluded';
    manual?: boolean;
    needs_review?: boolean;
};


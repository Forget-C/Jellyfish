/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { SourceSpan } from './SourceSpan';
/**
 * 读取本稿背景不改变事实写入目标。更新使用创作者指定的变化段。
 */
export type FactTarget = {
    mode: 'first' | 'full' | 'selection' | 'update' | 'handoff' | 'object';
    span?: (SourceSpan | null);
    identity_id?: (string | null);
};

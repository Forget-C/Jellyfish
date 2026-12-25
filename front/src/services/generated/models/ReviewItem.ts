/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { SourceSpan } from './SourceSpan';
/**
 * 本机稿按当前表达顺序提供，原文由服务端按位置取字。
 */
export type ReviewItem = {
    text: string;
    spans: Array<SourceSpan>;
    intentional?: boolean;
};

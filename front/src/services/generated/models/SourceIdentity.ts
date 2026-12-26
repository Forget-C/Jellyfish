/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { SourceAlias } from './SourceAlias';
import type { SourceReference } from './SourceReference';
/**
 * 人工建立的故事身份，名称与建立时的原文提及分别保存。
 */
export type SourceIdentity = {
    id: string;
    name: string;
    mentioned_only: boolean;
    source: string;
    attributes?: Record<string, (string | Array<string> | null)>;
    references?: Array<SourceReference>;
    aliases?: Array<SourceAlias>;
    start: number;
    end: number;
    excerpt: string;
    needs_review?: boolean;
};


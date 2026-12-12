/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 条目身份由所属卡和 id 共同确定，独立于排列和内容。
 */
export type AcceptanceRequirement = {
    id: string;
    content: string;
    importance?: 'required' | 'advisory';
    scope?: string;
    stage?: 'pre' | 'post' | 'both';
    source?: string;
    enabled?: boolean;
};

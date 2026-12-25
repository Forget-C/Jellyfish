/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 仅列出至少依赖一个新身份的可选项。
 */
export type DependentProposal = {
    token: string;
    action: '新建故事角色' | '采用关系';
    requires: Array<string>;
    owner: string;
    peer?: string;
    role_id?: string;
    semantic?: string;
    label: string;
    start: number;
    excerpt: string;
    conditions: Record<string, string>;
};

/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 仅提交明确编辑的角色，归属来自本章身份编号。
 */
export type RoleEdit = {
    start: number;
    end: number;
    excerpt: string;
    needs_review?: boolean;
    id: string;
    name: string;
    reason: string;
    scope: string;
    traits?: Array<string>;
};

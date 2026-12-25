/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { IdentityValue } from './IdentityValue';
/**
 * 姓名、类型及其必填项随身份建立，其他值需逐项选择。
 */
export type IdentityProposal = {
    token: string;
    owner: string;
    name: string;
    kind: (string | null);
    category: (string | null);
    start: number;
    excerpt: string;
    options: Array<IdentityValue>;
};

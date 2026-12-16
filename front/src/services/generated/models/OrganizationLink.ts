/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 逐边保存提议与模拟结果，缺证端是允许补查的范围。
 */
export type OrganizationLink = {
    left: string;
    right: string;
    basis: 'alias' | 'action' | 'continuity' | 'space' | 'identity' | 'explanation' | 'duplicate' | 'detail' | 'related';
    left_quote: string;
    right_quote: string;
    evidence: string;
    effective: boolean;
    reason: string;
    missing: Array<string>;
};

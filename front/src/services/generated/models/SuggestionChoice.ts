/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 只能处理刚核对过的具体建议。
 */
export type SuggestionChoice = {
    token: string;
    action: '采用称谓' | '仅保留本章' | '暂缓' | '拒绝本次' | '明确排除' | '修订决定';
    reason: string;
};

/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 仅处理本章预览中选定的反证，不改变上游身份。
 */
export type CounterevidenceReview = {
    key: string;
    action: '保留原值' | '纠正' | '补充解释' | '重新开放' | '暂缓';
    explanation?: string;
};

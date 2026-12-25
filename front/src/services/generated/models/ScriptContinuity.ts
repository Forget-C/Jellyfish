/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 仅关联生效动作与需要该状态或前提的项，不按场序推断。
 */
export type ScriptContinuity = {
    source: string;
    target: string;
    kind: '持有' | '伤势' | '空间位置' | '外观' | '未完动作' | '认知' | '时间' | '前因' | '必要条件';
    subject: string;
    excerpt: string;
    start: number;
    end: number;
};

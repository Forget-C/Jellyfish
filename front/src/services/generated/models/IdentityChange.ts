/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ReferenceEvidence } from './ReferenceEvidence';
/**
 * 将 source 并入 target。确认值来自同一草稿的预览。
 */
export type IdentityChange = {
    source: string;
    target: string;
    reason: string;
    /**
     * 按所选出处拆成新身份，省略时合并
     */
    move?: (Array<ReferenceEvidence> | null);
    confirmation?: (string | null);
};

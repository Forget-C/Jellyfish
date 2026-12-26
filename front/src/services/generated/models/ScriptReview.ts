/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ReviewItem } from './ReviewItem';
/**
 * 定向核对不得默认扩大为全篇。
 */
export type ScriptReview = {
    mode: 'targeted' | 'full';
    items: Array<ReviewItem>;
};

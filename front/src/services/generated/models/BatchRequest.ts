/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ChapterImpact } from './ChapterImpact';
/**
 * 所选影响项只用于与最新正式依据比对，不接受外部传入正文。
 */
export type BatchRequest = {
    request_id: string;
    questions: Array<ChapterImpact>;
};

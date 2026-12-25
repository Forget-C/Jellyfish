/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CandidateReference } from './CandidateReference';
/**
 * 首图只需要外貌要求，模型沿用租户默认图片模型。
 */
export type AppearanceCandidateRequest = {
    appearance: string;
    actor_features?: string;
    performance?: string;
    style?: string;
    portrait_template?: string;
    suggestion?: string;
    references?: Array<CandidateReference>;
};

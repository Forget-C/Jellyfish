/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CandidateReference } from './CandidateReference';
/**
 * 已有制作角色可作出处，未保存的试验只提供本次外貌文字。
 */
export type ProjectAppearanceCandidateRequest = {
    appearance: string;
    actor_features?: string;
    performance?: string;
    style?: string;
    portrait_template?: string;
    suggestion?: string;
    references?: Array<CandidateReference>;
    source_character_id?: (string | null);
};

/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CandidateEditSource } from './CandidateEditSource';
import type { CandidateReference } from './CandidateReference';
import type { PortraitEditSource } from './PortraitEditSource';
/**
 * 已有制作角色可作出处，未保存的试验只提供本次外貌文字。
 */
export type ProjectAppearanceCandidateRequest = {
    /**
     * 仅用于在原范围续做，不代替一次请求身份
     */
    creation_id?: (string | null);
    /**
     * 局改时只发送此原件与 appearance 中的修改要求
     */
    edit_source?: (CandidateEditSource | PortraitEditSource | null);
    appearance: string;
    source_actor_id?: (string | null);
    actor_features?: string;
    performance?: string;
    style?: string;
    portrait_template?: string;
    suggestion?: string;
    references?: Array<CandidateReference>;
    /**
     * 按确认顺序每项独立请求一张，不自动补齐视角
     */
    views?: Array<'UNKNOWN' | 'FRONT' | 'LEFT' | 'TOP' | 'BACK'>;
    expected_model_id?: (string | null);
    expected_model_name?: (string | null);
    source_character_id?: (string | null);
};

/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { FactParticipant } from './FactParticipant';
import type { FactSource } from './FactSource';
/**
 * 可用仅指所问的这一项，明示限制始终随依据传递。
 */
export type FactUse = {
    status: '可用' | '待核对' | '失效' | '无匹配';
    revision?: (number | null);
    action?: (string | null);
    story_time?: (string | null);
    layer?: (string | null);
    audience?: (string | null);
    participants?: Array<FactParticipant>;
    sources?: Array<FactSource>;
    restrictions?: Array<string>;
    questions?: Array<string>;
    owner?: (string | null);
    item?: (string | null);
    stance?: (string | null);
    scope?: (string | null);
};

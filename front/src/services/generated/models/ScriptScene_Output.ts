/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ScriptItem_Output } from './ScriptItem_Output';
import type { ScriptParticipant } from './ScriptParticipant';
/**
 * 稳定场次标识独立于场序。
 */
export type ScriptScene_Output = {
    id: string;
    heading?: string;
    source_number?: string;
    title?: string;
    location?: string;
    interior_exterior?: string;
    time_of_day?: string;
    story_time?: string;
    narrative_form?: string;
    notes?: string;
    requirements?: string;
    participants?: Array<ScriptParticipant>;
    items: Array<ScriptItem_Output>;
};

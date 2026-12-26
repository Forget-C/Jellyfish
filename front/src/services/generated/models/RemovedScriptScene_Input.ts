/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ScriptItem_Input } from './ScriptItem_Input';
import type { ScriptParticipant } from './ScriptParticipant';
/**
 * 场内项全部移走后，原场头和局部要求仍可单独删除。
 */
export type RemovedScriptScene_Input = {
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
    items: Array<ScriptItem_Input>;
};

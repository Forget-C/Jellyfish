/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ScriptObject } from './ScriptObject';
import type { ScriptScene_Output } from './ScriptScene_Output';
/**
 * 来源与正式原文快照由服务端填入，后续改稿不覆盖。
 */
export type AdoptedScript = {
    notes?: string;
    requirements?: string;
    objects?: Array<ScriptObject>;
    scenes: Array<ScriptScene_Output>;
    origin: string;
    source_text: string;
};

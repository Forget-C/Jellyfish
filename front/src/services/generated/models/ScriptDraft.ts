/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ScriptConversion } from './ScriptConversion';
import type { ScriptObject } from './ScriptObject';
import type { ScriptScene_Input } from './ScriptScene_Input';
/**
 * 手写稿提交时禁止空场和重复定位标识。
 */
export type ScriptDraft = {
    notes?: string;
    requirements?: string;
    conversion?: (ScriptConversion | null);
    objects?: Array<ScriptObject>;
    scenes: Array<ScriptScene_Input>;
};

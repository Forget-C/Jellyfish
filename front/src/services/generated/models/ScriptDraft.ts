/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ScriptObject } from './ScriptObject';
import type { ScriptScene } from './ScriptScene';
/**
 * 手写稿提交时禁止空场和重复定位标识。
 */
export type ScriptDraft = {
    notes?: string;
    requirements?: string;
    objects?: Array<ScriptObject>;
    scenes: Array<ScriptScene>;
};

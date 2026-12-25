/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ScriptScene } from './ScriptScene';
/**
 * 手写稿提交时禁止空场和重复定位标识。
 */
export type ScriptDraft = {
    notes?: string;
    requirements?: string;
    scenes: Array<ScriptScene>;
};

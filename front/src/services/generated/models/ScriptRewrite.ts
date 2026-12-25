/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { RewriteScene } from './RewriteScene';
import type { ScriptGuidance } from './ScriptGuidance';
/**
 * 仅发送可重做的项和另行批准的相邻场。
 */
export type ScriptRewrite = {
    targets: Array<RewriteScene>;
    neighbors?: Array<RewriteScene>;
    guidance?: Array<ScriptGuidance>;
};

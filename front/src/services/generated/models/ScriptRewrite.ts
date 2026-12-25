/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { RewriteScene } from './RewriteScene';
import type { ScriptGuidance } from './ScriptGuidance';
import type { ScriptInsertion } from './ScriptInsertion';
import type { ScriptLink } from './ScriptLink';
import type { SourceSpan } from './SourceSpan';
/**
 * 仅发送可重做的项和另行批准的相邻场。
 */
export type ScriptRewrite = {
    selection?: (SourceSpan | null);
    sources?: Array<ScriptLink>;
    insertion?: (ScriptInsertion | null);
    targets: Array<RewriteScene>;
    neighbors?: Array<RewriteScene>;
    guidance?: Array<ScriptGuidance>;
};

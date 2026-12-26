/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { RecipientEdit } from './RecipientEdit';
import type { ScriptConversion } from './ScriptConversion';
import type { ScriptIdentityBasis } from './ScriptIdentityBasis';
import type { ScriptObject } from './ScriptObject';
import type { ScriptRemoval_Output } from './ScriptRemoval_Output';
import type { ScriptScene_Output } from './ScriptScene_Output';
/**
 * 来源与正式原文快照由服务端填入，后续改稿不覆盖。
 */
export type AdoptedScript = {
    notes?: string;
    requirements?: string;
    conversion?: (ScriptConversion | null);
    objects?: Array<ScriptObject>;
    scenes: Array<ScriptScene_Output>;
    recipient_edits?: Array<RecipientEdit>;
    removals?: Array<ScriptRemoval_Output>;
    origin: 'manual' | 'converted';
    source_text: string;
    identity_basis?: (ScriptIdentityBasis | null);
};

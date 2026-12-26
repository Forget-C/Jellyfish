/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AdoptedScript } from './AdoptedScript';
import type { ScriptGuidance } from './ScriptGuidance';
import type { SourceExplanation } from './SourceExplanation';
/**
 * 一次正式保存的只读记录。
 */
export type ChapterRecord = {
    title: string;
    raw_text: string;
    condensed_text: string;
    source_explanations: Array<SourceExplanation>;
    understanding: (Record<string, any> | null);
    manual_decisions: Array<Record<string, any>>;
    script_guidance?: (Array<ScriptGuidance> | null);
    structured_script?: (AdoptedScript | null);
    id: number;
    saved_at: string;
    saved_by?: (string | null);
    restored_from?: (number | null);
    decided_by?: (string | null);
    initiated_by?: Array<string>;
};

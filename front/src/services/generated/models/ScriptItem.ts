/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ScriptParticipation } from './ScriptParticipation';
/**
 * 保留用户输入的空白和换行，只拒绝全空内容。
 */
export type ScriptItem = {
    id: string;
    kind: 'action' | 'dialogue' | 'description' | 'sound' | 'screen_text' | 'transition' | 'note';
    text: string;
    participant_ids?: Array<string>;
    participation?: Record<string, ScriptParticipation>;
    attributes?: Record<string, string>;
};

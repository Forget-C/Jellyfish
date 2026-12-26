/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ScriptAddition } from './ScriptAddition';
import type { ScriptHeader } from './ScriptHeader';
import type { ScriptParticipation } from './ScriptParticipation';
import type { ScriptPiece } from './ScriptPiece';
import type { ScriptRevision } from './ScriptRevision';
import type { ScriptUpdate } from './ScriptUpdate';
/**
 * 保留用户输入的空白和换行，只拒绝全空内容。
 */
export type ScriptItem_Output = {
    id: string;
    kind: 'action' | 'dialogue' | 'description' | 'sound' | 'screen_text' | 'transition' | 'note';
    text: string;
    piece?: (ScriptPiece | null);
    upstream?: (ScriptUpdate | null);
    revision?: (ScriptRevision | null);
    insertion?: (ScriptAddition | null);
    joined?: Array<ScriptHeader>;
    participant_ids?: Array<string>;
    participation?: Record<string, ScriptParticipation>;
    attributes?: Record<string, string>;
};

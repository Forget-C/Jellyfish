/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { PendingParticipant } from './PendingParticipant';
import type { ScriptContinuity } from './ScriptContinuity';
import type { ScriptFact } from './ScriptFact';
import type { ScriptLink } from './ScriptLink';
/**
 * 候选首次生成时的范围、解释和原始映射，采用前对照任务回执。
 */
export type ScriptConversion = {
    task_id: string;
    basis_version: string;
    start: number;
    end: number;
    explanations: Array<Record<string, any>>;
    references: Array<Record<string, any>>;
    pending_participants?: Array<PendingParticipant>;
    links: Array<ScriptLink>;
    guidance?: Array<Record<string, any>>;
    continuity?: Array<ScriptContinuity>;
    events?: Array<ScriptFact>;
    relations?: Array<ScriptFact>;
    fact_waits?: Array<ScriptFact>;
};

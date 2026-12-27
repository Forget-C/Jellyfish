/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ScriptContinuity } from './ScriptContinuity';
/**
 * 每个承接位置单独记录创作者指定的必要依据，不发起分镜任务。
 */
export type ContinuityNote = {
    edge: ScriptContinuity;
    need: 'script' | 'board' | 'footage' | 'look';
    look_id?: (string | null);
    observation?: string;
    action?: '' | 'repair' | 'carry' | 'defer' | 'exception' | 'redo';
    reason?: string;
    basis?: string;
    shot?: string;
};

/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { PromptReplacement } from './PromptReplacement';
export type VideoConfigRequest = {
    prompts?: Array<PromptReplacement>;
    action?: 'update' | 'keep' | 'adopt';
    decision_revision?: number;
    /**
     * 本次增量操作号。相同主体和内容重试只返回原回执。
     */
    request_id?: (string | null);
    revision: number;
    edit_token: string;
    basis_version: string;
    canvas_revision: number;
    card_id: string;
};

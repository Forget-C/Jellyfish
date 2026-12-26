/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ExperimentMessageRead } from './ExperimentMessageRead';
/**
 * A page of persistent messages from one single-modality trial.
 */
export type TrialChatHistory = {
    messages: Array<ExperimentMessageRead>;
    active_turn_ids?: (Array<string> | null);
};


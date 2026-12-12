/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CanvasAssistantConfirmationGroupReference } from './CanvasAssistantConfirmationGroupReference';
/**
 * Ask for an explanation of the current card without deciding its batch.
 */
export type CanvasAssistantConfirmationQuestion = {
    card_id: string;
    groups: Array<CanvasAssistantConfirmationGroupReference>;
};


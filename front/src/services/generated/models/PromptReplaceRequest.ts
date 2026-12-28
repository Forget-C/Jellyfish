/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { PromptReplacement } from './PromptReplacement';
export type PromptReplaceRequest = {
    revision: number;
    edit_token: string;
    basis_version: string;
    canvas_revision: number;
    choices: Array<PromptReplacement>;
};

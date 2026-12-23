/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { Attribute } from './Attribute';
import type { CandidatePage } from './CandidatePage';
export type CandidateResults = {
    project_id: string;
    empty: boolean;
    fields: Record<string, string>;
    pages: Array<CandidatePage>;
    definitions?: Record<string, Attribute>;
};

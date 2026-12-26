/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AdoptedScript } from './AdoptedScript';
export type PlanRead = {
    id: string;
    name: string;
    revision: number;
    chapter_id: string;
    basis_version: string;
    structured_script: AdoptedScript;
    shooting_order: Array<string>;
};

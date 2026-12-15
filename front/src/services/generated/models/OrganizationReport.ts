/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { OrganizationEntry } from './OrganizationEntry';
export type OrganizationReport = {
    id: string;
    finished: string;
    scope: string;
    before: number;
    after: number;
    reused: number;
    independent: number;
    entries: Array<OrganizationEntry>;
};

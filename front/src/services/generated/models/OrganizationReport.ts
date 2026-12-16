/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { OrganizationCorrection } from './OrganizationCorrection';
import type { OrganizationEntry } from './OrganizationEntry';
import type { OrganizationLink } from './OrganizationLink';
import type { OrganizationPreview } from './OrganizationPreview';
export type OrganizationReport = {
    corrections?: Array<OrganizationCorrection>;
    links?: Array<OrganizationLink>;
    unchecked_clues?: Record<string, Array<string>>;
    preview?: Array<OrganizationPreview>;
    id: string;
    finished: string;
    scope: string;
    before: number;
    after: number;
    reused: number;
    independent: number;
    entries: Array<OrganizationEntry>;
};

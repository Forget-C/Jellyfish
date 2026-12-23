/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { EvidenceReport } from './EvidenceReport';
export type RoleItem = {
    key: string;
    label: string;
    value: string;
    evidence: string;
    decision: string;
    pending?: boolean;
    options: Array<string>;
    support?: (EvidenceReport | null);
};

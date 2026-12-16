/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { OrganizationLink } from './OrganizationLink';
import type { OrganizationPreview } from './OrganizationPreview';
/**
 * 保留修正前的断点和复核结果，便于区分提议与写入。
 */
export type OrganizationCorrection = {
    rejected: Array<OrganizationLink>;
    issues: Array<OrganizationPreview>;
    checked: Array<OrganizationLink>;
    accepted: boolean;
};

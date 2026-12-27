/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type OrganizationRequest = {
    request_limit?: number;
    request_id: string;
    revision: number;
    members: Record<string, (string | null)>;
    visible?: (Record<string, (string | null)> | null);
    scope?: 'all' | 'filtered' | 'custom';
};

/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { PlanRoleReference } from './PlanRoleReference';
export type PlanDiscussion = {
    request_id: string;
    revision: number;
    scene_id: string;
    department: 'camera' | 'art';
    role_reference?: (PlanRoleReference | null);
    upstream_version?: (string | null);
    text: string;
};

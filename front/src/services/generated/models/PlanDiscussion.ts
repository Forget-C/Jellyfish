/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { BorrowCard } from './BorrowCard';
import type { BorrowExchange } from './BorrowExchange';
import type { BorrowScene } from './BorrowScene';
import type { PlanRoleReference } from './PlanRoleReference';
export type PlanDiscussion = {
    request_id: string;
    revision: number;
    scene_id: string;
    department: 'camera' | 'art';
    borrow?: (BorrowCard | BorrowScene | BorrowExchange | null);
    role_reference?: (PlanRoleReference | null);
    upstream_version?: (string | null);
    text: string;
};

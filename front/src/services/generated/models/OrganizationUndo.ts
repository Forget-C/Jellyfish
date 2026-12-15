/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { OrganizationUndoItem } from './OrganizationUndoItem';
export type OrganizationUndo = {
    items: Array<OrganizationUndoItem>;
    reasons?: Record<string, number>;
    id: string;
    count: number;
    skipped: number;
    scenes: Array<string>;
};

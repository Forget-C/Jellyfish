/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ManualObject } from './ManualObject';
export type PlanSave = {
    add_object?: (ManualObject | null);
    name: string;
    basis_version: string;
    /**
     * 首次创建传 0，改名传上次读取的修订
     */
    revision: number;
};

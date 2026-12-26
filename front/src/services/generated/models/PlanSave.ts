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
     * 首次创建传 0，更新传上次读取的修订
     */
    revision: number;
    /**
     * 按计划拍摄顺序排列的场次 ID，省略保留原范围
     */
    shooting_order?: (Array<string> | null);
};

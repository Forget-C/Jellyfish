/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 以来源修订和采用稿确认同稿复制，副本编号标识本次创建。
 */
export type PlanCopy = {
    target_id: string;
    name: string;
    revision: number;
    basis_version: string;
    requirements: boolean;
    statement: boolean;
    designs: boolean;
    objects: boolean;
};

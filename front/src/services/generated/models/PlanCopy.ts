/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 锁定来源修订和采用稿，指定章节版本时改用该版正式剧本另建。
 */
export type PlanCopy = {
    target_id: string;
    name: string;
    revision: number;
    basis_version: string;
    chapter_version?: (string | null);
    requirements: boolean;
    statement: boolean;
    designs: boolean;
    objects: boolean;
};

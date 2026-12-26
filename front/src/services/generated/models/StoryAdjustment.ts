/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 未指定目标时拆出一组成员，指定目标时将整个原身份合并到该身份。
 */
export type StoryAdjustment = {
    source_id: string;
    target_id?: (string | null);
    member_ids: Array<string>;
    name?: (string | null);
};


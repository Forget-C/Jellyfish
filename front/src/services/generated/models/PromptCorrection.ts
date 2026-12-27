/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 授权修正本人同版审查回执中的一项，不允许改绑素材。
 */
export type PromptCorrection = {
    review_id: string;
    /**
     * 审查发现的零基序号
     */
    index: number;
    /**
     * 有实质进展或新依据且额度允许时再试一次
     */
    retry?: boolean;
};

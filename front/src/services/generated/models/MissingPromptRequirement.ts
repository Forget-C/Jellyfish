/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 升级时无法解析的旧要求，只保留原位置与身份，修复前阻止生成。
 */
export type MissingPromptRequirement = {
    id: string;
    kind: 'missing_requirement';
    card_id: string;
    requirement_id: string;
};

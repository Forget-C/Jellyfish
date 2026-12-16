/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 本场成员在方案中的表现方式，原型和整体由故事身份标识。
 */
export type ProductionMapping = {
    relation: 'projection' | 'part' | 'group';
    identity_ids: Array<string>;
    /**
     * 群体必须明确指定重要角色，空列表表示全为背景成员。
     */
    important_ids?: (Array<string> | null);
    adaptation?: boolean;
};

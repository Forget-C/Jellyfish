/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 一处明确选用一张套内图片，顺序独立于套内展示顺序。
 */
export type FixedLookPhoto = {
    /**
     * 仅借用同项目另一角色的成员，不带入套别
     */
    borrowed?: boolean;
    character_id: string;
    look_id: string;
    look_image_id: string;
    file_id: string;
    purpose: string;
    order: number;
};

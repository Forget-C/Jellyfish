/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 直接采用明确核对过的项目演员档案成员和原文件。
 */
export type ProfileLook = {
    request_id: string;
    name: string;
    /**
     * 已单独选择项目演员，未指定时要求仍为角色默认演员
     */
    explicit_actor?: boolean;
    actor_id: string;
    profile_image_id: number;
    file_id: string;
};

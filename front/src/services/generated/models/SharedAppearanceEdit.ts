/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 通过指定成员修改共享描述，不改变该成员的确认状态。
 */
export type SharedAppearanceEdit = {
    member_id: string;
    task_id: (string | null);
    story_id: string;
    appearance_id: string;
    description: string;
};

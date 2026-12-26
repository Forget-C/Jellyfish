/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 只接受已选取的文字，不按角色、演员等编号补读其他资料。
 */
export type AppearanceAssistanceRequest = {
    action: 'extract' | 'optimize';
    text: string;
};

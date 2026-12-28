/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 仅提交用户勾选的镜卡和字段，值由服务端从锁定的正式方案取。
 */
export type DesignUpdateRequest = {
    revision: number;
    edit_token: string;
    basis_version: string;
    canvas_revision: number;
    selected: Record<string, Array<'camera' | 'intent' | 'picture' | 'sound' | 'duration'>>;
};

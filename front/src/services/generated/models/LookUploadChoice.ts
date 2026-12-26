/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 仅接收该角色下的上传回执，保留原列表位置。
 */
export type LookUploadChoice = {
    upload_id: string;
    actual_actor_id?: (string | null);
    view_angle: 'FRONT' | 'LEFT' | 'RIGHT' | 'TOP' | 'BACK' | 'THREE_QUARTER' | 'DETAIL' | 'UNKNOWN';
};

/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 上传使用暂存回执，项目文件使用本次选图标识并附原文件编号。
 */
export type LookUploadChoice = {
    upload_id: string;
    file_id?: (string | null);
    actual_actor_id?: (string | null);
    view_angle: 'FRONT' | 'LEFT' | 'RIGHT' | 'TOP' | 'BACK' | 'THREE_QUARTER' | 'DETAIL' | 'UNKNOWN';
};

/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 本镜已选的成员或动作片段图片。位置内输入顺序取引用列表次序。
 */
export type PositionPromptImage = {
    file_id: string;
    object_id: string;
    purpose: string;
    source: 'shot' | 'scene';
    participant_id: string;
    span_id?: (string | null);
};

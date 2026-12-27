/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 固定原件和用途，不以图片顺序或人物姓名定位。
 */
export type PlayerImage = {
    file_id: string;
    object_id: string;
    purpose: string;
    source: 'shot' | 'scene';
    input_order?: (number | null);
};

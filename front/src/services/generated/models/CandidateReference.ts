/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 图片顺序取自确认列表，用途随同一位置写入最终提示词。
 */
export type CandidateReference = {
    file_id: string;
    source_image_id?: (number | null);
    purpose: 'appearance' | 'role' | 'look' | 'costume_prop' | 'other';
};

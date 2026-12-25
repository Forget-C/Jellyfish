/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 按正式保存版本逐项核对关联，避免在项目回执中复制章稿。
 */
export type ChapterLink = {
    id: string;
    index: number;
    target: string;
    history_id: number;
    roles: Array<string>;
};

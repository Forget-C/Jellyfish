/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 长期建议仅绑定一个范围，选段按原文码点保存。
 */
export type ScriptGuidance = {
    scope: 'chapter' | 'selection' | 'scene' | 'item';
    text: string;
    target?: (string | null);
    start?: (number | null);
    excerpt?: (string | null);
};

/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 打开及接管可改变编辑者，刷新只做核对。
 */
export type EditorCommand = {
    action: 'open' | 'check' | 'take' | 'release';
    epoch?: (number | null);
};

/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 随采用稿保存的身份清单。留存确认只影响这份剧本的拍摄资格。
 */
export type ScriptIdentityBasis = {
    status: 'missing' | 'pending' | 'confirmed';
    assignments: Array<Record<string, any>>;
};

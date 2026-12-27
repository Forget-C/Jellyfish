/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 单镜落实一条共同要求。由他镜承担时须指定已落实的镜头。
 */
export type ApplyDesign = {
    shot_id: string;
    source: string;
    status: 'here' | 'elsewhere' | 'production' | 'exception' | 'conflict';
    note: string;
    other_id?: (string | null);
    technique?: (string | null);
};

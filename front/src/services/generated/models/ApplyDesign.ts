/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 单镜落实一条共同要求。由他镜承担时须指定已落实的镜头。
 */
export type ApplyDesign = {
    shot_id: string;
    /**
     * 本镜落实共用声画时机时相对镜头起点的秒数
     */
    cue_start?: (number | null);
    source: string;
    status: 'here' | 'elsewhere' | 'production' | 'exception' | 'conflict';
    note: string;
    other_id?: (string | null);
    technique?: (string | null);
};

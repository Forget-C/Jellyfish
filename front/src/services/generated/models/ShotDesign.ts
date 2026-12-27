/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 正式决定在一镜内的定位，来源键独立于镜头顺序。
 */
export type ShotDesign = {
    source: string;
    cue_start?: (number | null);
    part: string;
    target: string;
    content: Record<string, any>;
    changed?: boolean;
    status?: ('here' | 'elsewhere' | 'production' | 'exception' | 'conflict' | null);
    note?: string;
    other_id?: (string | null);
};

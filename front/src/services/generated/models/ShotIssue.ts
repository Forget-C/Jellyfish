/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 规则核对的实际镜头。整镜遗漏时按剧本顺序给出相邻锚点。
 */
export type ShotIssue = {
    target: string;
    shot_ids: Array<string>;
    reason: string;
    impact: string;
    next_step: string;
    review?: boolean;
};

/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 只读核对方案内已保存的镜头，不产生可采用的候选。
 */
export type ShotReview = {
    focus: 'all' | 'coverage' | 'direction' | 'camera' | 'art' | 'performance' | 'blocking' | 'editing' | 'sound';
    shot_id?: (string | null);
    /**
     * 除 target 外同时审查的场次
     */
    scenes?: Array<string>;
};

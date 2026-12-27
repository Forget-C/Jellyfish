/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 默认只读核对已保存镜头。单镜补漏需明确授权，并独立复查。
 */
export type ShotReview = {
    focus: 'all' | 'coverage' | 'direction' | 'camera' | 'art' | 'performance' | 'blocking' | 'editing' | 'sound';
    shot_id?: (string | null);
    /**
     * 本镜遗漏问题与已有尝试。仅 sound 补声音或 blocking 补动作收尾，采用后才改稿。
     */
    correction?: (string | null);
    /**
     * 仅局部补漏可授权。独立复查确认新依据或实质进展且额度足够时最多再补一次。
     */
    retry?: boolean;
    /**
     * 除 target 外同时审查的场次
     */
    scenes?: Array<string>;
};

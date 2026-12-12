/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 生成卡计划执行的自动验收。
 */
export type CanvasAutomaticCheckEstimate = {
    categories: Array<string>;
    check_card_id: string;
    target_card_id: string;
    product_count: number;
    check_model_id?: (string | null);
    check_model_name?: (string | null);
    observation_method: 'text' | 'image' | 'video_frame' | 'video_sequence' | 'video_mixed';
    estimated_calls: number;
    reason?: (string | null);
};

/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AppliedVideoConfig } from './AppliedVideoConfig';
/**
 * 制作归属不构成素材输入，只有 segment 的相对顺序表示连续制作。
 */
export type ShotProduction = {
    model_card_id: string;
    kept_video?: (string | null);
    applied_video?: (AppliedVideoConfig | null);
    role: 'image' | 'start_frame' | 'end_frame' | 'segment' | 'alternative' | 'text';
    position_id?: (string | null);
};

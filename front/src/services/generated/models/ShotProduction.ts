/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 制作归属不构成素材输入，只有 segment 的相对顺序表示连续制作。
 */
export type ShotProduction = {
    model_card_id: string;
    role: 'image' | 'start_frame' | 'end_frame' | 'segment' | 'alternative' | 'text';
    position_id?: (string | null);
};

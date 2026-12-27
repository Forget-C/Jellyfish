/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 仅核对涉及的原视角与两侧默认图，不要求整套版本一致。
 */
export type LookAngleCorrection = {
    expected_angle: 'FRONT' | 'LEFT' | 'RIGHT' | 'TOP' | 'BACK' | 'THREE_QUARTER' | 'DETAIL' | 'UNKNOWN';
    view_angle: 'FRONT' | 'LEFT' | 'RIGHT' | 'TOP' | 'BACK' | 'THREE_QUARTER' | 'DETAIL' | 'UNKNOWN';
    previous_default_id: (string | null);
    destination_default_id: (string | null);
};

/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 核对用户看到的目标视角和对应范围内的原选择。
 */
export type LookImageSelection = {
    expected_angle: 'FRONT' | 'LEFT' | 'RIGHT' | 'TOP' | 'BACK' | 'THREE_QUARTER' | 'DETAIL' | 'UNKNOWN';
    expected_image_id: (string | null);
};

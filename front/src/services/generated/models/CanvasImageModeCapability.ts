/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 画布图片操作允许的画幅、档位及其实际提交尺寸。
 */
export type CanvasImageModeCapability = {
    supported: boolean;
    resolution_profiles: Record<string, Record<string, string>>;
    default_resolution_profile: string;
    max_count: number;
    max_reference_images?: (number | null);
};


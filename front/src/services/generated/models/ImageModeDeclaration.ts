/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AssetViewAngle } from './AssetViewAngle';
/**
 * 某种图片操作的模型级参数限制，省略表示沿用适配器范围。
 */
export type ImageModeDeclaration = {
    supported?: (boolean | null);
    sizes?: (Array<string> | null);
    ratios?: (Array<string> | null);
    resolution_profiles?: (Array<string> | null);
    max_outputs?: (number | null);
    max_reference_images?: (number | null);
    /**
     * 定妆照允许的目标视角，未声明时沿用业务范围
     */
    look_angles?: (Array<AssetViewAngle> | null);
    /**
     * 定妆照允许的参考用途，未声明时沿用业务范围
     */
    look_reference_roles?: (Array<'identity' | 'costume' | 'prop' | 'layout' | 'style' | 'design'> | null);
    seed?: (boolean | null);
    watermark?: (boolean | null);
};

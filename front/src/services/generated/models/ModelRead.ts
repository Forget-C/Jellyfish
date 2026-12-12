/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { EffectiveModelCapabilities } from './EffectiveModelCapabilities';
import type { ImageModeDeclaration } from './ImageModeDeclaration';
import type { ModelCapabilityProfile_Output } from './ModelCapabilityProfile_Output';
import type { ModelCategoryKey } from './ModelCategoryKey';
import type { VideoModeDeclaration } from './VideoModeDeclaration';
/**
 * 对外返回的模型信息。
 */
export type ModelRead = {
    /**
     * 模型名称
     */
    name: string;
    /**
     * 模型类别：text/image/video
     */
    category: ModelCategoryKey;
    /**
     * 所属供应商 ID
     */
    provider_id: string;
    /**
     * 模型参数（JSON）
     */
    params?: Record<string, any>;
    /**
     * 说明
     */
    description?: string;
    /**
     * 创建人
     */
    created_by?: string;
    /**
     * 模型 ID
     */
    id: string;
    capability_profile?: ModelCapabilityProfile_Output;
    effective_capabilities?: EffectiveModelCapabilities;
    storyboard_inspection_capabilities?: EffectiveModelCapabilities;
    effective_image_modes?: Record<string, ImageModeDeclaration>;
    effective_video_modes?: Record<string, VideoModeDeclaration>;
};


/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { EffectiveModelCapabilities } from './EffectiveModelCapabilities';
import type { ImageModeDeclaration } from './ImageModeDeclaration';
import type { VideoModeDeclaration } from './VideoModeDeclaration';
/**
 * 指定连接、模型及操作可用的执行方式和参数范围。
 */
export type ModelOperationCapabilities = {
    features?: EffectiveModelCapabilities;
    image_modes?: Record<string, ImageModeDeclaration>;
    video_modes?: Record<string, VideoModeDeclaration>;
};


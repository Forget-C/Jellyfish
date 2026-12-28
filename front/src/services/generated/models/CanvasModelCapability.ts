/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AudioCapability } from './AudioCapability';
import type { CanvasImageModeCapability } from './CanvasImageModeCapability';
import type { EffectiveModelCapabilities } from './EffectiveModelCapabilities';
import type { VideoModeDeclaration } from './VideoModeDeclaration';
import type { VideoModeDefaultOutput } from './VideoModeDefaultOutput';
/**
 * 当前适配器真正接入的模态、用途、组合、数量及参数范围。
 */
export type CanvasModelCapability = {
    model_id: string;
    modality: 'text' | 'image' | 'video';
    input_ports: Array<string>;
    /**
     * 模型声明的展开后正文字符上限，未声明时不推算
     */
    max_prompt_chars?: (number | null);
    native_audio_output?: AudioCapability;
    audio_switch?: AudioCapability;
    audio_reference_input?: AudioCapability;
    ratios?: Array<string>;
    resolution_profiles?: Record<string, Record<string, string>>;
    image_modes?: Record<string, CanvasImageModeCapability>;
    min_count?: number;
    max_count?: number;
    reference_max_count?: (number | null);
    max_reference_images?: (number | null);
    supports_duplicate_reference_images?: boolean;
    min_seconds?: (number | null);
    max_seconds?: (number | null);
    video_modes?: Record<string, VideoModeDeclaration>;
    video_default_outputs?: Record<string, VideoModeDefaultOutput>;
    supports_seed?: boolean;
    supports_subject_reference_with_frame_reference?: boolean;
    advisory_subject_image_limit?: (number | null);
    can_enable_subject_images?: boolean;
    requires_first_frame_for_last_frame?: boolean;
    max_subjects?: (number | null);
    max_images_per_subject?: (number | null);
    max_videos_per_subject?: (number | null);
    max_media_per_subject?: (number | null);
    max_total_subject_videos?: (number | null);
    text_capabilities?: (EffectiveModelCapabilities | null);
};

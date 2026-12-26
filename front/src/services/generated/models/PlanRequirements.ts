/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 本方案实际保留的整套要求，留空的字段不回退到项目设置。
 */
export type PlanRequirements = {
    /**
     * 共同方向
     */
    creative_direction?: (string | null);
    /**
     * 导演要求
     */
    directing_requirements?: (string | null);
    /**
     * 摄影要求
     */
    cinematography_requirements?: (string | null);
    /**
     * 美术要求
     */
    art_requirements?: (string | null);
    /**
     * 表演要求
     */
    performance_requirements?: (string | null);
    /**
     * 声音要求
     */
    sound_requirements?: (string | null);
    /**
     * 剪辑要求
     */
    editing_requirements?: (string | null);
    visual_style?: string;
    video_ratio?: string;
};

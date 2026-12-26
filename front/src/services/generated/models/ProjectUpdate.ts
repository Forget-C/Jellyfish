/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ProjectStyle } from './ProjectStyle';
import type { ProjectVisualStyle } from './ProjectVisualStyle';
export type ProjectUpdate = {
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
    /**
     * 源图片 ID，保存时克隆；显式 null 恢复默认，省略保留当前封面
     */
    cover_file_id?: (string | null);
    name?: (string | null);
    description?: (string | null);
    /**
     * 题材/风格
     */
    style?: (ProjectStyle | null);
    visual_style?: (ProjectVisualStyle | null);
    seed?: (number | null);
    unify_style?: (boolean | null);
    progress?: (number | null);
    default_video_ratio?: (string | null);
    stats?: (Record<string, any> | null);
};

/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ProjectFacts } from './ProjectFacts';
import type { ProjectStyle } from './ProjectStyle';
import type { ProjectVisualStyle } from './ProjectVisualStyle';
export type ProjectRead = {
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
     * 项目名称
     */
    name: string;
    /**
     * 项目简介
     */
    description?: string;
    /**
     * 题材/风格
     */
    style: ProjectStyle;
    /**
     * 画面表现形式
     */
    visual_style?: ProjectVisualStyle;
    /**
     * 随机种子
     */
    seed?: number;
    /**
     * 是否统一风格
     */
    unify_style?: boolean;
    /**
     * 进度百分比（0-100）
     */
    progress?: number;
    /**
     * 项目保存的默认视频比例；现行生成使用各次提交的画幅
     */
    default_video_ratio?: (string | null);
    /**
     * 聚合统计（JSON）
     */
    stats?: Record<string, any>;
    /**
     * 区分同号重建项目的本机暂存范围
     */
    draft_instance_id?: (string | null);
    facts?: (ProjectFacts | null);
    /**
     * 已保存的项目封面副本 ID
     */
    cover_file_id?: (string | null);
    id: string;
};

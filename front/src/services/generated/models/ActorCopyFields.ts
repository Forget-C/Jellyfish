/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ProjectStyle } from './ProjectStyle';
import type { ProjectVisualStyle } from './ProjectVisualStyle';
/**
 * 只核对显式选择的档案项，风格来自演员本身。
 */
export type ActorCopyFields = {
    /**
     * 补充信息
     */
    supplementary_info?: string;
    /**
     * 外观年龄
     */
    age_appearance?: (string | null);
    /**
     * 性别设定
     */
    gender?: (string | null);
    /**
     * 体型
     */
    build?: (string | null);
    /**
     * 五官特征
     */
    facial_features?: (string | null);
    /**
     * 肤色
     */
    skin_tone?: (string | null);
    /**
     * 发型发色
     */
    hair?: (string | null);
    tags?: (Array<string> | null);
    visual_style?: (ProjectVisualStyle | null);
    style?: (ProjectStyle | null);
};

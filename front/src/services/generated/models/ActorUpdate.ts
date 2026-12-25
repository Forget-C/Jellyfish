/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AssetPromptReference } from './AssetPromptReference';
import type { ProjectStyle } from './ProjectStyle';
import type { ProjectVisualStyle } from './ProjectVisualStyle';
/**
 * 局部更新演员设定，区分未传与显式清空。
 */
export type ActorUpdate = {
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
    /**
     * 更新长期参考时必须提供原列表，原先为空时传 []
     */
    expected_references?: Array<AssetPromptReference>;
    /**
     * 更新文字、标签或风格时逐字段提供对应原值，不含图片参考和详情开放标记
     */
    expected_settings?: Record<string, (string | Array<string> | null)>;
    references?: Array<AssetPromptReference>;
    details_editable?: (boolean | null);
    name?: (string | null);
    tags?: (Array<string> | null);
    prompt_template_id?: (string | null);
    view_count?: (number | null);
    style?: (ProjectStyle | null);
    visual_style?: (ProjectVisualStyle | null);
};


/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AssetPromptReference } from './AssetPromptReference';
import type { ProjectStyle } from './ProjectStyle';
import type { ProjectVisualStyle } from './ProjectVisualStyle';
/**
 * 更新角色自身设定和明确参考，拒绝未知分类字段。
 */
export type CharacterUpdate = {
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
    description?: (string | null);
    style?: (ProjectStyle | null);
    visual_style?: (ProjectVisualStyle | null);
};


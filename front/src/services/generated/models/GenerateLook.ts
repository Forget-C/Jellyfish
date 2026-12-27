/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AssetPromptReference } from './AssetPromptReference';
import type { AssetViewAngle } from './AssetViewAngle';
import type { ProjectStyle } from './ProjectStyle';
import type { ProjectVisualStyle } from './ProjectVisualStyle';
import type { SupplementSource } from './SupplementSource';
/**
 * 从已保存套别重新渲染并提交一个视角。
 */
export type GenerateLook = {
    style?: (ProjectStyle | null);
    visual_style?: (ProjectVisualStyle | null);
    mode?: 'generate' | 'edit';
    /**
     * 局部修改的对象和目标效果
     */
    edit_instruction?: string;
    /**
     * 局部修改时明确保持的内容
     */
    preserve_instruction?: string;
    /**
     * 未传使用推荐图；空列表明确不用参考图
     */
    references?: (Array<AssetPromptReference> | null);
    /**
     * 构图
     */
    framing_instruction?: (string | null);
    /**
     * 背景
     */
    background_instruction?: (string | null);
    /**
     * 灯光
     */
    lighting_instruction?: (string | null);
    /**
     * 细节强调
     */
    visible_detail_instruction?: (string | null);
    /**
     * 排除内容
     */
    negative_prompt?: (string | null);
    /**
     * 本次附加要求，不回写资产
     */
    additional_instruction?: string;
    request_id: string;
    /**
     * 明确在原套试做新人，区分普通补图与换角重制
     */
    in_place_trial?: boolean;
    /**
     * 已核对的定妆照预览，输入变化后须重新预览
     */
    expected_render_id?: (string | null);
    supplement_sources?: Array<SupplementSource>;
    /**
     * 局部修改所选的定妆照成员
     */
    look_image_id?: (string | null);
    /**
     * 局改须与原图实际演员一致，未记录时留空
     */
    actual_actor_id?: (string | null);
    model_id: string;
    view_angle: AssetViewAngle;
};

/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ActorCreate } from './ActorCreate';
import type { AssetPromptReference } from './AssetPromptReference';
import type { AssetViewAngle } from './AssetViewAngle';
import type { CharacterCreate } from './CharacterCreate';
import type { CostumeCreate } from './CostumeCreate';
import type { ProjectStyle } from './ProjectStyle';
import type { ProjectVisualStyle } from './ProjectVisualStyle';
import type { PropCreate } from './PropCreate';
import type { SceneCreate } from './SceneCreate';
import type { SupplementSource } from './SupplementSource';
/**
 * 仅预览本地对象草稿，不创建对象、图片或任务。
 */
export type DraftAssetPromptRenderBody = {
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
    asset_type: 'actor' | 'character' | 'prop' | 'scene' | 'costume';
    resource: (ActorCreate | CharacterCreate | SceneCreate | PropCreate | CostumeCreate);
    view_angle?: AssetViewAngle;
    /**
     * 明确在原套试做新人，区分普通补图与换角重制
     */
    in_place_trial?: boolean;
    supplement_sources?: Array<SupplementSource>;
    /**
     * 局改须与原图实际演员一致，未记录时留空
     */
    actual_actor_id?: (string | null);
    /**
     * 局部修改所选的定妆照成员
     */
    look_image_id?: (string | null);
    /**
     * 当前角色的定妆照套别，未选套别时预览档案照
     */
    look_id?: (string | null);
    /**
     * 已选图片模型，检查是否接受本次输入
     */
    model_id?: (string | null);
    /**
     * 局部修改预览所用的当前对象图片
     */
    image_id?: (number | null);
};

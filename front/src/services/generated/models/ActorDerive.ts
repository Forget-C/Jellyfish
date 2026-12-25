/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ActorCopyFields } from './ActorCopyFields';
import type { ProjectStyle } from './ProjectStyle';
import type { ProjectVisualStyle } from './ProjectVisualStyle';
import type { ReviewedProfileImage } from './ReviewedProfileImage';
/**
 * 只接受新演员的独立资料和核对过的归属，不接受选角、参考或任务。
 */
export type ActorDerive = {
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
    id: string;
    name: string;
    project_id: (string | null);
    /**
     * 衍生时沿用的来源字段原值，手改及清空项不参与核对
     */
    expected_actor_fields?: (ActorCopyFields | null);
    /**
     * 衍生时确认的同范围档案照及显示选择
     */
    expected_profile_images?: Array<ReviewedProfileImage>;
    tags?: Array<string>;
    style?: ProjectStyle;
    visual_style?: ProjectVisualStyle;
};

/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ActorCopyFields } from './ActorCopyFields';
import type { ReviewedProfileImage } from './ReviewedProfileImage';
import type { UploadedAssetImage } from './UploadedAssetImage';
/**
 * 客户端身份用于重试；来源和权限只能由服务端决定。
 */
export type ImageSourceRequest = {
    id: string;
    name: string;
    project_id?: (string | null);
    source_id?: (string | null);
    /**
     * 已有直接副本时明确再次导入独立演员
     */
    reimport_actor?: boolean;
    /**
     * 导入已核对的演员外貌、标签和自身风格，未提供档案照核对信息时不复制图片
     */
    expected_actor_fields?: (ActorCopyFields | null);
    /**
     * 从库新导入演员须提交核对过的外貌或档案照。原请求重试可取回已有结果。
     */
    expected_profile_images?: (Array<ReviewedProfileImage> | null);
    supplementary_info?: (string | null);
    primary_file_id?: (string | null);
    images?: Array<UploadedAssetImage>;
};

/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ActorCopyFields } from './ActorCopyFields';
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
     * 仅导入已核对的演员外貌、标签和自身风格，不复制图片
     */
    expected_actor_fields?: (ActorCopyFields | null);
    supplementary_info?: (string | null);
    primary_file_id?: (string | null);
    images?: Array<UploadedAssetImage>;
};

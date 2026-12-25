/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ActorFields } from './ActorFields';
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
     * 仅导入已核对的库演员外貌文字，不复制图片
     */
    expected_actor_fields?: (ActorFields | null);
    supplementary_info?: (string | null);
    primary_file_id?: (string | null);
    images?: Array<UploadedAssetImage>;
};

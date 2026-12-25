/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ActorFields } from './ActorFields';
import type { ReviewedProfileImage } from './ReviewedProfileImage';
/**
 * 独立入库时可指定副本名称，角色预览后提交已核对的档案照。
 */
export type LibraryCopyRequest = {
    /**
     * 仅复制项目演员文字时提交已选外貌字段及保存原值，不复制图片。
     */
    expected_actor_fields?: (ActorFields | null);
    /**
     * 角色首次转为库演员时必传已核对的全部档案照。找回已有副本可省略。
     */
    expected_profile_images?: (Array<ReviewedProfileImage> | null);
    name?: (string | null);
};

/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ActorCopyFields } from './ActorCopyFields';
import type { ReviewedProfileImage } from './ReviewedProfileImage';
/**
 * 独立入库时可指定副本名称，角色预览后提交已核对的档案照。
 */
export type LibraryCopyRequest = {
    /**
     * 提交项目演员已选外貌、标签和自身风格的保存原值，不复制图片。
     */
    expected_actor_fields?: (ActorCopyFields | null);
    /**
     * 角色首次转为库演员时必传已核对的全部档案照。找回已有副本可省略。
     */
    expected_profile_images?: (Array<ReviewedProfileImage> | null);
    name?: (string | null);
};

/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ActorCopyFields } from './ActorCopyFields';
import type { ReviewedProfileImage } from './ReviewedProfileImage';
/**
 * 独立入库时可指定副本名称，人物预览后提交已核对的档案照。
 */
export type LibraryCopyRequest = {
    /**
     * 提交项目演员已选外貌、标签和自身风格的保存原值。
     */
    expected_actor_fields?: (ActorCopyFields | null);
    /**
     * 演员或角色入库时提交已核对的档案照。找回已有副本可省略。
     */
    expected_profile_images?: (Array<ReviewedProfileImage> | null);
    name?: (string | null);
};

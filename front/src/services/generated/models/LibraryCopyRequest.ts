/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ActorCopyFields } from './ActorCopyFields';
import type { ReviewedProfileImage } from './ReviewedProfileImage';
/**
 * 独立入库时可指定副本名称，演员预览后提交已核对的档案照。
 */
export type LibraryCopyRequest = {
    /**
     * 演员入库重试沿用同一标识，删除后主动重新入库需换新标识。
     */
    request_id?: (string | null);
    /**
     * 提交项目演员已选外貌、标签和自身风格的保存原值。
     */
    expected_actor_fields?: (ActorCopyFields | null);
    /**
     * 新建演员副本须提交核对过的外貌或档案照。找回已有副本可省略。
     */
    expected_profile_images?: (Array<ReviewedProfileImage> | null);
    name?: (string | null);
};

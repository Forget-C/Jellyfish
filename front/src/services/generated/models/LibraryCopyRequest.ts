/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ReviewedProfileImage } from './ReviewedProfileImage';
/**
 * 独立入库时可指定副本名称，角色预览后提交已核对的档案照。
 */
export type LibraryCopyRequest = {
    expected_profile_images?: (Array<ReviewedProfileImage> | null);
    name?: (string | null);
};

/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ActorCopyFields } from './ActorCopyFields';
import type { ActorDisplayChoice } from './ActorDisplayChoice';
import type { ReviewedProfileImage } from './ReviewedProfileImage';
/**
 * 逐项核对双方已保存的演员资料。最终非空值与明确清空的字段分开提交。
 */
export type ActorLibraryUpdate = {
    request_id: string;
    target_id: string;
    expected_source: ActorCopyFields;
    expected_target: ActorCopyFields;
    values: ActorCopyFields;
    clear?: Array<string>;
    display_choices?: Array<ActorDisplayChoice>;
    append_images?: Array<ReviewedProfileImage>;
    retained_images?: (Array<ReviewedProfileImage> | null);
};

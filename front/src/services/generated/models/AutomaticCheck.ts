/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 生成卡唯一的自动验收设置。
 */
export type AutomaticCheck = {
    enabled?: boolean;
    check_model_id?: (string | null);
    post_check_categories?: Array<'R01' | 'R02' | 'R03' | 'R04' | 'R05' | 'R06'>;
    disabled_items?: Array<string>;
};

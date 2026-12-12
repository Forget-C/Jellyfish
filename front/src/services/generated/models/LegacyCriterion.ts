/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { DesignScope } from './DesignScope';
/**
 * 升级前整卡身份、来源与限制仅供回看，不参与验收。
 */
export type LegacyCriterion = {
    criterion_id?: (string | null);
    source_locator?: string;
    scope?: DesignScope;
};

/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { PlanCastingSuggestion } from './PlanCastingSuggestion';
export type ApiResponse_dict_str__PlanCastingSuggestion__ = {
    /**
     * 与 HTTP 状态码一致
     */
    code?: number;
    /**
     * 提示信息
     */
    message?: string;
    /**
     * 实际数据
     */
    data?: (Record<string, PlanCastingSuggestion> | null);
    /**
     * 附加元信息
     */
    meta?: (Record<string, any> | null);
};

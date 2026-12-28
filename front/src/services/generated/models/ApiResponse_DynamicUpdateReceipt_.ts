/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { DynamicUpdateReceipt } from './DynamicUpdateReceipt';
export type ApiResponse_DynamicUpdateReceipt_ = {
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
    data?: (DynamicUpdateReceipt | null);
    /**
     * 附加元信息
     */
    meta?: (Record<string, any> | null);
};

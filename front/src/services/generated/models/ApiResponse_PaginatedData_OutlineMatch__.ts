/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { PaginatedData_OutlineMatch_ } from './PaginatedData_OutlineMatch_';
export type ApiResponse_PaginatedData_OutlineMatch__ = {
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
    data?: (PaginatedData_OutlineMatch_ | null);
    /**
     * 附加元信息
     */
    meta?: (Record<string, any> | null);
};

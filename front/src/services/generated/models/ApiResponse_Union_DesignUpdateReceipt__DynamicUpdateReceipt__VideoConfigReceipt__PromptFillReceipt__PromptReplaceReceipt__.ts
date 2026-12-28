/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { DesignUpdateReceipt } from './DesignUpdateReceipt';
import type { DynamicUpdateReceipt } from './DynamicUpdateReceipt';
import type { PromptFillReceipt } from './PromptFillReceipt';
import type { PromptReplaceReceipt } from './PromptReplaceReceipt';
import type { VideoConfigReceipt } from './VideoConfigReceipt';
export type ApiResponse_Union_DesignUpdateReceipt__DynamicUpdateReceipt__VideoConfigReceipt__PromptFillReceipt__PromptReplaceReceipt__ = {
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
    data?: (DesignUpdateReceipt | DynamicUpdateReceipt | VideoConfigReceipt | PromptFillReceipt | PromptReplaceReceipt | null);
    /**
     * 附加元信息
     */
    meta?: (Record<string, any> | null);
};

/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 提交或重放一次资产分析。
 */
export type AssetAnalysisRequest = {
    /**
     * 本次分析使用的资产描述
     */
    description: string;
    /**
     * 资产名称或补充上下文
     */
    context?: (string | null);
    /**
     * 业务操作的请求标识
     */
    request_id: string;
};


/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 用量中的估算 Token 单列。没有定价和账单时不推算费用。
 */
export type BatchUsage = {
    used: Record<string, number>;
    pending: Record<string, number>;
    remaining: Record<string, number>;
    estimated: Record<string, number>;
};

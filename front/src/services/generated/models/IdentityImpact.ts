/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 预演结果包含调整后全部章节理解，存在冲突时不能确认。
 */
export type IdentityImpact = {
    reason: string;
    evidence: Array<Record<string, any>>;
    conflicts: Array<Record<string, any>>;
    understanding: Record<string, any>;
    confirmation: (string | null);
};

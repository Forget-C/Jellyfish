/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * 确认采用预览过的解释版本，成果范围须与核对时一致。
 */
export type ExplanationSync = {
    revision: number;
    version: string;
    expected_impact: Record<string, (string | null)>;
};

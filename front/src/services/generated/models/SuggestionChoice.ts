/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AdditionalSource } from './AdditionalSource';
/**
 * 只能处理刚核对过的具体建议。
 */
export type SuggestionChoice = {
    token: string;
    expected_basis_version?: (string | null);
    action: '追加出处' | '采用属性' | '新建故事角色' | '更新故事角色' | '采用关系' | '采用称谓' | '仅保留本章' | '暂缓' | '拒绝本次' | '明确排除' | '修订决定';
    reason: string;
    additional?: Array<AdditionalSource>;
    grouping?: ('各章独立支持' | '各章须合读' | null);
};


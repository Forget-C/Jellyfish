/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AcceptanceRequirement } from './AcceptanceRequirement';
import type { LegacyCriterion } from './LegacyCriterion';
/**
 * 观察单一模型生成目标。目标身份来自专用连线，报告不属于编辑文档。
 */
export type CheckCard = {
    id: string;
    type_version?: number;
    type?: string;
    name?: string;
    acceptance_requirements?: Array<AcceptanceRequirement>;
    legacy_criterion?: (LegacyCriterion | null);
    enabled_categories?: Array<string>;
    post_check_categories?: Array<string>;
    check_model_id?: (string | null);
    disabled_items?: Array<string>;
    scope_notes?: Record<string, string>;
};

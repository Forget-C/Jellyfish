/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { OutputIdentity } from './OutputIdentity';
/**
 * Propose one independently selectable acceptance requirement.
 */
export type AcceptanceRequirementEdit = {
    kind: 'acceptance_requirement';
    requirement_id: string;
    /**
     * 验收卡直连候选的 source，按正文顺序。空列表表示通用要求。
     */
    sources?: Array<OutputIdentity>;
};

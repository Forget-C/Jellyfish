/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { DeletionImpact } from './DeletionImpact';
import type { PlanLoss } from './PlanLoss';
/**
 * 提交时重新核对章稿及受影响的依据组。
 */
export type DeletionPreview = {
    token: string;
    items: Array<DeletionImpact>;
    plans?: Array<PlanLoss>;
};

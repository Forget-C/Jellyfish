/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ShootingCheckReport } from './ShootingCheckReport';
/**
 * 分析候选只读，不自动采用。
 */
export type DraftAnalysis = {
    status: string;
    report?: (ShootingCheckReport | null);
    error?: (string | null);
};

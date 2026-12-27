/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ShotStaging } from './ShotStaging';
/**
 * 方案内稳定镜头编号与正式剧本条目，列表位置仅表示呈现顺序。
 */
export type PlanShot = {
    intent: string;
    picture?: string;
    sound?: string;
    technique: string;
    staging?: (ShotStaging | null);
    duration: number;
    id: string;
    item_ids: Array<string>;
};

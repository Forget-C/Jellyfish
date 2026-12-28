/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { FirstDeliveryReceipt } from './FirstDeliveryReceipt';
export type PlanSummary = {
    id: string;
    name: string;
    revision: number;
    first_delivery?: (FirstDeliveryReceipt | null);
    updated_at: string;
    scene_count: number;
    /**
     * 正式分镜覆盖全部条目且规则核对通过的场次数
     */
    storyboard_scene_count?: number;
    /**
     * 完成分镜且全部正式镜头已加入画布的场次数
     */
    delivered_scene_count?: number;
    current_script: boolean;
};

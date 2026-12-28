/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AddedPlanShot } from './AddedPlanShot';
import type { OmittedShot } from './OmittedShot';
/**
 * 首次成功的固定对应，不随两侧后续修改漂移。
 */
export type FirstDeliveryReceipt = {
    chapter_id: string;
    plan_id: string;
    revision: number;
    basis_version: string;
    scene_id: string;
    shot_id: string;
    canvas_id: string;
    canvas_revision: number;
    card_id: string;
    /**
     * 含首镜的完整对应，旧回执沿用单镜字段
     */
    added?: Array<AddedPlanShot>;
    omitted?: Array<OmittedShot>;
};

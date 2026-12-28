/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { DeliveryImageChoice } from './DeliveryImageChoice';
export type AddedPlanShot = {
    image_choices?: Array<DeliveryImageChoice>;
    scene_id: string;
    /**
     * 按剧本场序明确纳入同一镜头的其余场次
     */
    other_scene_ids?: Array<string>;
    shot_id: string;
    card_id: string;
};

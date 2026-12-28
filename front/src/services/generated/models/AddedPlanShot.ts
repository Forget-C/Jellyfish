/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { DeliveryImageChoice } from './DeliveryImageChoice';
export type AddedPlanShot = {
    /**
     * 本镜制作位置。备选须整组加入，且主拍法对应位置已存在或同时加入。首交省略为全部，补交需明确指定，空列表仅交设计。回执仅记录实际加入的位置。
     */
    position_ids?: (Array<string> | null);
    image_choices?: Array<DeliveryImageChoice>;
    scene_id: string;
    /**
     * 按剧本场序明确纳入同一镜头的其余场次
     */
    other_scene_ids?: Array<string>;
    shot_id: string;
    card_id: string;
};

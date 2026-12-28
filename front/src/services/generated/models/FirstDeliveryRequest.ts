/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { DeliveryImageChoice } from './DeliveryImageChoice';
import type { DeliverySelection } from './DeliverySelection';
/**
 * 仅提交所见范围与依据，镜头和剧本都从正式方案取。
 */
export type FirstDeliveryRequest = {
    /**
     * 本镜主拍法位置。首交省略为全部，补交需明确指定，空列表仅交设计。回执仅记录实际加入的位置。
     */
    position_ids?: (Array<string> | null);
    image_choices?: Array<DeliveryImageChoice>;
    scene_id: string;
    /**
     * 按剧本场序明确纳入同一镜头的其余场次
     */
    other_scene_ids?: Array<string>;
    shot_id: string;
    revision: number;
    edit_token: string;
    basis_version: string;
    /**
     * 首镜之外明确纳入的文字镜头
     */
    additional?: Array<DeliverySelection>;
};

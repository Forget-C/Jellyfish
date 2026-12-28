/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { DeliveredCasting } from './DeliveredCasting';
/**
 * 本镜实际使用的方案对象与画布描述卡对应。空形象编号表示默认形象。
 */
export type DeliveredAppearance = {
    casting?: (DeliveredCasting | null);
    object_id: string;
    look_id: (string | null);
    look_name: string;
    card_id: string;
    item_id: (string | null);
    participant_id: (string | null);
    name: string;
    position: string;
    state: string;
    variation: string;
    reference_file_id: (string | null);
    reference_note: string;
};

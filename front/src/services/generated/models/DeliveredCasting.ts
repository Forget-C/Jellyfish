/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { FixedLookPhoto } from './FixedLookPhoto';
/**
 * 按本条参与位置保留有效选角与所用成员，演员和图片形成依据分列。
 */
export type DeliveredCasting = {
    character_id: string;
    character_name: string;
    actor_id: (string | null);
    actor_name: (string | null);
    scope: 'plan' | 'scene' | 'action';
    photo: (FixedLookPhoto | null);
    angle: (string | null);
    photo_actor_id: (string | null);
    omitted: boolean;
};

/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { PlayerImage } from './PlayerImage';
/**
 * 只覆盖本次交付的一个参与位置，不改写方案原图。
 */
export type DeliveryImageChoice = {
    participant_id: string;
    span_id?: (string | null);
    reference: (PlayerImage | 'none' | 'review');
};

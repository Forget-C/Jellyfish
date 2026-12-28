/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { LookRetention } from './LookRetention';
export type PhotoUpdatePosition = {
    scene_id: string;
    participant_id: string;
    item_id: string;
    purpose: string;
    order: number;
    retain?: (LookRetention | null);
};

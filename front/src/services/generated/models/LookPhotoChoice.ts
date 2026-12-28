/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { BringLook } from './BringLook';
import type { FixedLookPhoto } from './FixedLookPhoto';
import type { LookRetention } from './LookRetention';
export type LookPhotoChoice = {
    bring?: (BringLook | null);
    scene_id: string;
    participant_id: string;
    item_id: string;
    photo: (FixedLookPhoto | null);
    retain?: (LookRetention | null);
};

/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { BringLook } from './BringLook';
import type { FixedLookPhoto } from './FixedLookPhoto';
import type { LookRetention } from './LookRetention';
import type { PhotoUpdate } from './PhotoUpdate';
export type LookPhotoChoice = {
    update?: (PhotoUpdate | null);
    bring?: (BringLook | null);
    scene_id: string;
    participant_id: string;
    item_id: string;
    photo: (FixedLookPhoto | null);
    retain?: (LookRetention | null);
};

/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { FixedActorPhoto } from './FixedActorPhoto';
export type ActorPhotoChoice = {
    scene_id: string;
    participant_id: string;
    item_id: string;
    /**
     * 仅解除本次出镜时明确传 null
     */
    photo: (FixedActorPhoto | null);
};

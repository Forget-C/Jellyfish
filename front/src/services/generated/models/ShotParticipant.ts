/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ShotParticipantReference } from './ShotParticipantReference';
/**
 * 同一对象可有多位具体参与者，未指定的本镜安排保留为空。
 */
export type ShotParticipant = {
    participant_id: string;
    binding_id?: (string | null);
    identity?: string;
    look?: string;
    position?: string;
    costume?: string;
    prop?: string;
    action?: string;
    visible?: string;
    audible?: string;
    references?: Array<ShotParticipantReference>;
};

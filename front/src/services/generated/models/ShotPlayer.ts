/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ActionSpan } from './ActionSpan';
import type { PlayerImage } from './PlayerImage';
/**
 * 按参与者编号记录本镜调度，同一故事身份可同时出现多次。
 */
export type ShotPlayer = {
    participant_id: string;
    reference?: (PlayerImage | 'none' | 'review' | null);
    spans?: Array<ActionSpan>;
    alias?: string;
    interval?: string;
    position?: string;
    gaze?: string;
    holding?: string;
    action?: string;
    belief?: string;
};

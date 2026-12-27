/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ShotPlayer } from './ShotPlayer';
import type { ShotTransfer } from './ShotTransfer';
/**
 * 仅为本镜的表演和承接安排，不改变剧本和剧情事实。
 */
export type ShotStaging = {
    players?: Array<ShotPlayer>;
    phase?: string;
    continuity?: string;
    transfer?: (ShotTransfer | null);
    ownership?: string;
    audience?: string;
};

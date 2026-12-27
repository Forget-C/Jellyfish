/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ShotProductionPosition } from './ShotProductionPosition';
/**
 * 主拍法下的单张图片或外部要求。项目图片仅作为计划来源。
 */
export type StillPosition = {
    shot_id: string;
    approach_id: string;
    position: ShotProductionPosition;
    source?: string;
    file_id?: (string | null);
};

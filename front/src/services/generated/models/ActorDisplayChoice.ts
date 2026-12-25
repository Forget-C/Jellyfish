/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AssetViewAngle } from './AssetViewAngle';
/**
 * 单独核对目标已有成员和即将替换的显示位置。
 */
export type ActorDisplayChoice = {
    position: 'primary' | 'view_default';
    previous_id: (number | null);
    id: number;
    file_id: string;
    view_angle: (AssetViewAngle | string);
};

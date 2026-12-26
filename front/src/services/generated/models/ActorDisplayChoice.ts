/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AssetViewAngle } from './AssetViewAngle';
/**
 * 核对目标已有成员或本次追加的来源成员和即将替换的显示位置。
 */
export type ActorDisplayChoice = {
    position: 'primary' | 'view_default';
    /**
     * 选用本次追加的来源成员，确认后指向其新副本
     */
    appended?: boolean;
    previous_id: (number | null);
    id: number;
    file_id: string;
    view_angle: (AssetViewAngle | string);
};

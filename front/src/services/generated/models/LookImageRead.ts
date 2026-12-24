/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AssetViewAngle } from './AssetViewAngle';
import type { LookActorRead } from './LookActorRead';
/**
 * 实际图片及其当前选择。
 */
export type LookImageRead = {
    id: string;
    look_id: string;
    file_id: string;
    source: string;
    view_angle: AssetViewAngle;
    is_primary: boolean;
    is_view_default: boolean;
    actual_actor?: (LookActorRead | null);
};

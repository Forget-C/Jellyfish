/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AssetViewAngle } from './AssetViewAngle';
/**
 * 人物入库时，创作者实际核对过的档案成员和选择。
 */
export type ReviewedProfileImage = {
    id: number;
    file_id: string;
    view_angle: (AssetViewAngle | string);
    is_primary: boolean;
    is_view_default: boolean;
    /**
     * 本成员是否为演员副本主图
     */
    copy_primary?: (boolean | null);
    /**
     * 本成员是否为演员副本该视角默认图
     */
    copy_view_default?: (boolean | null);
};

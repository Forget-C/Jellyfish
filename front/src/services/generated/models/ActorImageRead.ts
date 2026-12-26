/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AssetQualityLevel } from './AssetQualityLevel';
import type { AssetViewAngle } from './AssetViewAngle';
export type ActorImageRead = {
    id: number;
    actor_id: string;
    quality_level?: AssetQualityLevel;
    view_angle?: (AssetViewAngle | string);
    is_view_default?: boolean;
    is_primary?: boolean;
    file_id?: (string | null);
    width?: (number | null);
    height?: (number | null);
    format?: string;
    /**
     * 此图片的展示提示词变量覆盖
     */
    prompt_overrides?: Record<string, string>;
};

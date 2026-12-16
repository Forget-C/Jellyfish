/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ProductionMapping } from './ProductionMapping';
/**
 * 制作对象同一形象的共享卡。story_id 表示方案分组，各场原文身份与制作决定单独保留。
 */
export type CanvasStoryboardObject = {
    object_id: string;
    description_card_id: string;
    reference_card_id: string;
    origin?: 'prepared' | 'missed';
    story_id?: (string | null);
    story_name?: (string | null);
    appearance_id?: (string | null);
    appearance_name?: (string | null);
    scene_source_identities?: Record<string, string>;
    scene_production_mappings?: Record<string, ProductionMapping>;
    scene_names?: Record<string, string>;
};

/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ProductionMapping } from './ProductionMapping';
import type { SourceSpan } from './SourceSpan';
/**
 * 经用户确认的项目主图身份。
 */
export type AdoptedObject = {
    id: string;
    kind: 'character' | 'scene' | 'prop';
    name: string;
    description: string;
    excerpt: string;
    span: (SourceSpan | null);
    backfill_task_id?: (string | null);
    suggested_asset_id?: (string | null);
    suggested_story_id?: (string | null);
    asset_id?: (string | null);
    /**
     * 另行制作前的分组，撤销映射时恢复。
     */
    previous_story_id?: (string | null);
    production_mapping?: (ProductionMapping | null);
    manual_scene_id?: (string | null);
    image_file_id?: (string | null);
    /**
     * 确认时关联的原文故事身份，独立于本方案的制作分组。
     */
    source_identity_id?: (string | null);
    story_id?: (string | null);
    appearance_id?: string;
};

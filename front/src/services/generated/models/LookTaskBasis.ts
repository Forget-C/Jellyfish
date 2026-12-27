/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AssetPromptReference } from './AssetPromptReference';
import type { AssetViewAngle } from './AssetViewAngle';
import type { LookActorRead } from './LookActorRead';
import type { SupplementSource } from './SupplementSource';
/**
 * 仅从任务受理时的记录投影。历史未留存的资料不回查当前资源。
 */
export type LookTaskBasis = {
    actual_actor?: (LookActorRead | null);
    /**
     * 局部修改所选的定妆照成员
     */
    look_image_id?: (string | null);
    references: Array<AssetPromptReference>;
    supplement_sources?: Array<SupplementSource>;
    reference_names?: Record<string, string>;
    execution_prompt: string;
    model_name: string;
    file_id?: (string | null);
    character_id: string;
    look_id: string;
    character_name?: (string | null);
    look_name?: (string | null);
    action?: ('create' | 'append' | 'edit' | 'remake' | 'trial' | null);
    view_angle: AssetViewAngle;
    instructions: Record<string, string>;
    count?: (number | null);
    reference_file_ids: Array<string>;
};

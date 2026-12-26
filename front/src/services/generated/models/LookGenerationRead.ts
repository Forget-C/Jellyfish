/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AssetPromptReference } from './AssetPromptReference';
import type { LookActorRead } from './LookActorRead';
import type { SupplementSource } from './SupplementSource';
/**
 * 仅任务私有读取者可见提交时的实际输入。
 */
export type LookGenerationRead = {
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
};

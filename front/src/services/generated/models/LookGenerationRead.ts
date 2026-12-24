/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AssetPromptReference } from './AssetPromptReference';
import type { LookActorRead } from './LookActorRead';
/**
 * 仅任务私有读取者可见提交时的实际输入。
 */
export type LookGenerationRead = {
    actual_actor?: (LookActorRead | null);
    references: Array<AssetPromptReference>;
    execution_prompt: string;
    model_name: string;
    file_id?: (string | null);
};


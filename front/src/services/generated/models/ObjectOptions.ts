/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AssetSummary } from './AssetSummary';
import type { SceneObjectCandidate } from './SceneObjectCandidate';
/**
 * 当前场次最后一次提取进度及可供核对的项目资产。
 */
export type ObjectOptions = {
    task_id?: (string | null);
    candidate_task_id?: (string | null);
    status?: (string | null);
    error?: (string | null);
    candidates?: Array<SceneObjectCandidate>;
    assets?: Array<AssetSummary>;
};

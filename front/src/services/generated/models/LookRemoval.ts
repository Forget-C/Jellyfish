/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AssetPromptReference } from './AssetPromptReference';
import type { LookImageRead } from './LookImageRead';
/**
 * 仅核对确认时的角色、套别、说明、参考和成员，不接收任务详情作为删除依据。
 */
export type LookRemoval = {
    references?: Array<AssetPromptReference>;
    description?: (string | null);
    hair_makeup?: (string | null);
    costume?: (string | null);
    props?: (string | null);
    requirements?: (string | null);
    id: string;
    character_id: string;
    name: string;
    preferred?: boolean;
    images: Array<LookImageRead>;
};

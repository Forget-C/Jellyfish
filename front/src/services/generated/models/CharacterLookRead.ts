/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AssetPromptReference } from './AssetPromptReference';
import type { LookImageRead } from './LookImageRead';
/**
 * 只返回有可用图片的套别。
 */
export type CharacterLookRead = {
    references?: Array<AssetPromptReference>;
    description?: (string | null);
    hair_makeup?: (string | null);
    costume?: (string | null);
    props?: (string | null);
    requirements?: (string | null);
    id: string;
    character_id: string;
    name: string;
    images: Array<LookImageRead>;
};

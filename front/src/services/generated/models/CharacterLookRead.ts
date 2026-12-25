/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AssetPromptReference } from './AssetPromptReference';
import type { LookImageRead } from './LookImageRead';
import type { LookOrigin } from './LookOrigin';
import type { LookTaskRead } from './LookTaskRead';
/**
 * 管理视图可包含准备中的套别，此时 images 为空。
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
    preferred?: boolean;
    images: Array<LookImageRead>;
    derived_from?: (LookOrigin | null);
    tasks?: Array<LookTaskRead>;
};

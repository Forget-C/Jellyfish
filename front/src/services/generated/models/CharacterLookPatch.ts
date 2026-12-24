/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AssetPromptReference } from './AssetPromptReference';
import type { LookEditValues } from './LookEditValues';
/**
 * 按字段核对修改前的值。
 */
export type CharacterLookPatch = {
    references?: Array<AssetPromptReference>;
    description?: (string | null);
    hair_makeup?: (string | null);
    costume?: (string | null);
    props?: (string | null);
    requirements?: (string | null);
    name?: (string | null);
    expected?: (LookEditValues | null);
};

/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AssetPromptReference } from './AssetPromptReference';
import type { DeriveImage } from './DeriveImage';
/**
 * 按确认顺序衍生独立成员。
 */
export type DeriveLook = {
    request_id: string;
    name: string;
    references?: Array<AssetPromptReference>;
    description?: (string | null);
    hair_makeup?: (string | null);
    costume?: (string | null);
    props?: (string | null);
    requirements?: (string | null);
    target_character_id?: (string | null);
    images: Array<DeriveImage>;
};

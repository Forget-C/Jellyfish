/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AssetPromptReference } from './AssetPromptReference';
import type { DeriveImage } from './DeriveImage';
import type { LookRemoval } from './LookRemoval';
/**
 * 按确认顺序衍生独立成员。提供原套快照时允许编辑新套说明。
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
    expected_source?: (LookRemoval | null);
    remake_actor_id?: (string | null);
    /**
     * 场次按另选人选重制时核对项目默认，显式 null 表示未选角。省略时按项目默认重制。
     */
    expected_default_actor_id?: (string | null);
};

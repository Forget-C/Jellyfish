/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AssetPromptReference } from './AssetPromptReference';
import type { RemovalLook } from './RemovalLook';
/**
 * 删除项影响按实际归属列出。
 */
export type CastRemoval = {
    references: Array<AssetPromptReference>;
    performer_credits: Array<string>;
    roles: Array<string>;
    looks: Array<RemovalLook>;
    name: string;
    image_count: number;
    default_actor: (string | null);
    blockers: Array<string>;
    review: string;
};

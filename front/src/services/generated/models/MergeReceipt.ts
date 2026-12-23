/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { StoryIdentity } from './StoryIdentity';
import type { StoryRelation } from './StoryRelation';
export type MergeReceipt = {
    request_id: string;
    result: StoryIdentity;
    absorbed: StoryIdentity;
    relations: Array<StoryRelation>;
    duplicates: Record<string, string>;
    endpoints: Record<string, string>;
};

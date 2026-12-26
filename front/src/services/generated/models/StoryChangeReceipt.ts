/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { StoryRelation } from './StoryRelation';
/**
 * The original and resulting decisions in selection order.
 */
export type StoryChangeReceipt = {
    project_id: string;
    request_id: string;
    originals: Array<StoryRelation>;
    results: Array<StoryRelation>;
};


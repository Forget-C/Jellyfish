/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { RoleItem } from './RoleItem';
import type { StoryIdentity } from './StoryIdentity';
export type RolePreview = {
    owner: StoryIdentity;
    destination: (StoryIdentity | null);
    items: Array<RoleItem>;
    basis?: string;
};

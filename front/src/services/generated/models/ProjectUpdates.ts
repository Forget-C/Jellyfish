/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { IdentityGroup } from './IdentityGroup';
import type { SuggestionChoice } from './SuggestionChoice';
/**
 * 每个新建组或单项建议独立生效。
 */
export type ProjectUpdates = {
    request_id: string;
    groups: Array<(IdentityGroup | SuggestionChoice)>;
};

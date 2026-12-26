/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { RelationEdit } from './RelationEdit';
/**
 * Return the complete preview basis, even for a single relation.
 */
export type StoryCommit = {
    items: Array<RelationEdit>;
    request_id: string;
    basis: Record<string, string>;
};


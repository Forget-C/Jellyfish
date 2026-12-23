/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * One independent creator decision supports this relation and its qualifiers.
 */
export type StoryRelation = {
    source_id: string;
    target_id: string;
    semantic: 'older_sibling' | 'parent' | 'sibling' | 'spouse' | 'relative' | 'unspecified_kin';
    term?: (string | null);
    kinship_type?: (string | null);
    scope: string;
    evidence: string;
    confirmed_setting: boolean;
    request_id: string;
    project_id: string;
    id: string;
    revision: number;
    category?: string;
    symmetric: boolean;
};

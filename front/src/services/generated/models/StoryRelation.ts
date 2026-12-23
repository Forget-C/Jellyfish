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
    semantic: 'older_sibling' | 'parent' | 'sibling' | 'spouse' | 'relative' | 'unspecified_kin' | 'mentor' | 'partner' | 'member' | 'employed' | 'subordinate';
    position?: (string | null);
    condition?: (string | null);
    start_year?: (number | null);
    end_year?: (number | null);
    term?: (string | null);
    kinship_type?: (string | null);
    scope: string;
    evidence: string;
    confirmed_setting: boolean;
    request_id: string;
    project_id: string;
    id: string;
    revision: number;
    category: 'kinship' | 'social' | 'organization';
    evidence_start?: (number | null);
    restored_from?: (number | null);
    migrated?: boolean;
    symmetric: boolean;
};

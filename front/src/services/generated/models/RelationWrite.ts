/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
/**
 * Create a relation or edit a specific revision.
 */
export type RelationWrite = {
    source_id: string;
    target_id: string;
    semantic: 'older_sibling' | 'parent' | 'sibling' | 'spouse' | 'relative' | 'unspecified_kin' | 'mentor' | 'partner' | 'member' | 'employed' | 'subordinate' | 'owns' | 'holds' | 'keeps' | 'uses' | 'manages' | 'controls' | 'located' | 'adjacent' | 'part_of' | 'special' | 'special_pair';
    /**
     * 所有、空间、组成及特殊联系须确认长期或跨章适用
     */
    reusable?: (boolean | null);
    share?: (string | null);
    name?: (string | null);
    source_role?: (string | null);
    target_role?: (string | null);
    role?: (string | null);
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
    relation_id?: (string | null);
    expected_revision: number;
};

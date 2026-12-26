/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AliasCondition } from './AliasCondition';
import type { RoleWrite } from './RoleWrite';
/**
 * Create with revision zero, or submit the complete edited setting.
 */
export type StoryWrite = {
    request_id: string;
    expected_revision: number;
    identity_id?: (string | null);
    attributes: Record<string, (string | Array<string> | null)>;
    role?: (RoleWrite | null);
    alias_conditions?: (Array<AliasCondition> | null);
    dispositions?: Record<string, string>;
    statements?: Record<string, Array<'affirmed' | 'denied' | 'disputed'>>;
};


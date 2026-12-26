/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { RoleNote } from './RoleNote';
/**
 * A stage is owned by one identity. Its confirmation covers only this stage.
 */
export type StoryRole = {
    id: string;
    name: string;
    identification?: (string | null);
    stage: string;
    plot_scope?: (string | null);
    traits?: Array<string>;
    evidence: string;
    confirmation: 'pending' | 'confirmed';
    identity_id: string;
    decision_id: string;
    created_by_decision: string;
    notes?: Array<RoleNote>;
};


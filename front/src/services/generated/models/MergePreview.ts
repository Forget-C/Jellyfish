/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ChapterLink } from './ChapterLink';
import type { EvidenceReport } from './EvidenceReport';
import type { StoryIdentity } from './StoryIdentity';
import type { StoryRelation } from './StoryRelation';
export type MergePreview = {
    keep: StoryIdentity;
    absorb: StoryIdentity;
    previous: Array<StoryIdentity>;
    evidence: Array<EvidenceReport>;
    chapters?: Array<ChapterLink>;
    conflicts: Array<string>;
    blockers: Array<string>;
    relations: Array<StoryRelation>;
    duplicates: Record<string, string>;
    endpoints: Record<string, string>;
    same_facts: Record<string, string>;
    readings: Record<string, string>;
    basis?: string;
};

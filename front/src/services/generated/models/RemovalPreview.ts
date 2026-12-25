/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ChapterLink } from './ChapterLink';
import type { EvidenceReport } from './EvidenceReport';
import type { StoryIdentity } from './StoryIdentity';
import type { StoryRelation } from './StoryRelation';
export type RemovalPreview = {
    identity: StoryIdentity;
    evidence: EvidenceReport;
    relations: Array<StoryRelation>;
    endpoints: Record<string, string>;
    previous: Array<StoryIdentity>;
    chapters?: Array<ChapterLink>;
    blockers: Array<string>;
    basis?: string;
};

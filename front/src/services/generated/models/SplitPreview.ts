/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ChapterLink } from './ChapterLink';
import type { EvidenceFact } from './EvidenceFact';
import type { SplitLink } from './SplitLink';
import type { StoryIdentity } from './StoryIdentity';
export type SplitPreview = {
    original: StoryIdentity;
    facts: Array<EvidenceFact>;
    chapters?: Array<ChapterLink>;
    links: Array<SplitLink>;
    redirects: Array<string>;
    basis: string;
};


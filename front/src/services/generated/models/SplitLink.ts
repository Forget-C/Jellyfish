/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { EvidenceFact } from './EvidenceFact';
import type { StoryRelation } from './StoryRelation';
export type SplitLink = {
    before: StoryRelation;
    facts: Array<EvidenceFact>;
    reading: string;
    peer: string;
    paused: boolean;
};

